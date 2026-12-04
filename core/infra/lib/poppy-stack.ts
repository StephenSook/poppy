// The poppy stack: one Aurora DSQL cluster, one HTTP API on Lambda, private S3 buckets for
// stored model outputs and export files, and one CloudFront site per app folder.
// Each site serves its built app and sends /v1/* to the API, so the browser calls the API
// on the same origin. No app is named here: every built folder under apps/ becomes a site.
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dsql from 'aws-cdk-lib/aws-dsql';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const apiDist = join(repoRoot, 'core', 'services', 'api', 'dist');
const appsDir = join(repoRoot, 'apps');

/** App folders that have a built site (dist/index.html), in a stable order. */
export function builtApps(dir: string = appsDir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, 'dist', 'index.html')))
    .sort();
}

function privateBucket(scope: Construct, id: string): s3.Bucket {
  return new s3.Bucket(scope, id, {
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    encryption: s3.BucketEncryption.S3_MANAGED,
    enforceSSL: true,
    removalPolicy: RemovalPolicy.RETAIN,
  });
}

export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    if (!existsSync(join(apiDist, 'lambda.mjs'))) {
      throw new Error('Build the API first: pnpm --filter @poppy/api build');
    }

    // Database: Aurora DSQL, no VPC, IAM authentication, deletion protection on.
    const cluster = new dsql.CfnCluster(this, 'Database', { deletionProtectionEnabled: true });
    const dsqlEndpoint = `${cluster.attrIdentifier}.dsql.${this.region}.on.aws`;

    // Stored model outputs (read by the API, checked against runs.output_hash) and export files.
    const outputs = privateBucket(this, 'Outputs');
    outputs.addToResourcePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        principals: [new iam.AnyPrincipal()],
        actions: ['s3:DeleteObject', 's3:DeleteObjectVersion'],
        resources: [outputs.arnForObjects('*')],
        conditions: { StringNotLike: { 'aws:PrincipalArn': `arn:aws:iam::${this.account}:role/aws-reserved/*` } },
      }),
    );
    const exportFiles = privateBucket(this, 'Exports');

    // The HTTP API on Lambda (arm64, Node.js 24). The bundle is core/services/api/dist/lambda.mjs.
    const apiLogs = new logs.LogGroup(this, 'ApiLogs', { retention: logs.RetentionDays.ONE_MONTH });
    const api = new lambda.Function(this, 'Api', {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'lambda.handler',
      code: lambda.Code.fromAsset(apiDist),
      memorySize: 1024,
      timeout: Duration.seconds(20),
      logGroup: apiLogs,
      environment: {
        DSQL_ENDPOINT: dsqlEndpoint,
        DSQL_USER: 'admin',
        OUTPUT_BUCKET: outputs.bucketName,
        EXPORT_BUCKET: exportFiles.bucketName,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
    api.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['dsql:DbConnectAdmin'], resources: [cluster.attrResourceArn] }),
    );
    outputs.grantRead(api);
    exportFiles.grantRead(api);

    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      defaultIntegration: new HttpLambdaIntegration('ApiIntegration', api),
    });
    const apiDomain = `${httpApi.apiId}.execute-api.${this.region}.amazonaws.com`;

    // Single-page app routing: a path with no file extension serves index.html. Only the site
    // behavior uses it, so API errors under /v1/* reach the browser unchanged.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        "function handler(event) { var r = event.request; if (r.uri.indexOf('.') === -1) { r.uri = '/index.html'; } return r; }",
      ),
    });

    builtApps().forEach((name, index) => {
      const key = `Site${String(index)}`;
      const bucket = privateBucket(this, `${key}Bucket`);
      const distribution = new cloudfront.Distribution(this, `${key}Cdn`, {
        comment: `poppy ${name}`,
        defaultRootObject: 'index.html',
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          functionAssociations: [{ function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
        },
        additionalBehaviors: {
          '/v1/*': {
            origin: new origins.HttpOrigin(apiDomain),
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          },
        },
      });
      new s3deploy.BucketDeployment(this, `${key}Deploy`, {
        sources: [s3deploy.Source.asset(join(appsDir, name, 'dist'))],
        destinationBucket: bucket,
        distribution,
        distributionPaths: ['/*'],
      });
      new CfnOutput(this, `${key}Url`, { value: `https://${distribution.distributionDomainName}`, description: name });
    });

    new CfnOutput(this, 'ApiUrl', { value: httpApi.apiEndpoint });
    new CfnOutput(this, 'DsqlEndpoint', { value: dsqlEndpoint });
    new CfnOutput(this, 'OutputBucket', { value: outputs.bucketName });
    new CfnOutput(this, 'ExportBucket', { value: exportFiles.bucketName });
  }
}
