// The poppy stack: one HTTP API on Lambda, private S3 buckets for stored model outputs and
// export files, and the database the API reads.
//
// Database (context `database`):
//   'url' (default): a PostgreSQL URL kept in AWS Secrets Manager as poppy/database-url.
//                    The Lambda gets only the secret's ARN and reads the value at cold start.
//   'dsql':          an Aurora DSQL cluster with IAM authentication.
// Sites (context `sites`):
//   'none' (default): the apps are hosted elsewhere and forward /v1/* to the API.
//   'cloudfront':     one CloudFront site per built app folder, with /v1/* sent to the API.
// No app is named here: every built folder under apps/ becomes a site.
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
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const apiDist = join(repoRoot, 'core', 'services', 'api', 'dist');
const appsDir = join(repoRoot, 'apps');

/** The Secrets Manager name that holds the PostgreSQL URL when `database` is 'url'. */
export const DATABASE_URL_SECRET = 'poppy/database-url';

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

function contextChoice(stack: Stack, key: string, allowed: readonly string[]): string {
  const value: unknown = stack.node.tryGetContext(key) ?? allowed[0];
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`Context ${key} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    if (!existsSync(join(apiDist, 'lambda.mjs'))) {
      throw new Error('Build the API first: pnpm --filter @poppy/api build');
    }
    const database = contextChoice(this, 'database', ['url', 'dsql']);
    const sites = contextChoice(this, 'sites', ['none', 'cloudfront']);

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

    const environment: Record<string, string> = {
      OUTPUT_BUCKET: outputs.bucketName,
      EXPORT_BUCKET: exportFiles.bucketName,
      NODE_OPTIONS: '--enable-source-maps',
    };
    // How long a voter holds a seat. Unset keeps the API default (24 hours); the API checks the range.
    const seatTtlMs: unknown = this.node.tryGetContext('seatTtlMs');
    if (seatTtlMs !== undefined) {
      if (typeof seatTtlMs !== 'string' || !/^\d+$/.test(seatTtlMs)) {
        throw new Error('Context seatTtlMs must be a whole number of milliseconds, as a string');
      }
      environment['SEAT_TTL_MS'] = seatTtlMs;
    }
    let cluster: dsql.CfnCluster | undefined;
    let databaseUrl: secretsmanager.ISecret | undefined;
    if (database === 'dsql') {
      // Aurora DSQL, no VPC, IAM authentication, deletion protection on.
      cluster = new dsql.CfnCluster(this, 'Database', { deletionProtectionEnabled: true });
      environment['DSQL_ENDPOINT'] = `${cluster.attrIdentifier}.dsql.${this.region}.on.aws`;
      environment['DSQL_USER'] = 'admin';
    } else {
      // Only the secret's ARN is passed. The API reads the URL at cold start and keeps it in
      // memory, so the URL is not in the template or the function's configuration.
      databaseUrl = secretsmanager.Secret.fromSecretNameV2(this, 'DatabaseUrl', DATABASE_URL_SECRET);
      environment['DATABASE_URL_SECRET_ARN'] = databaseUrl.secretArn;
    }

    // The HTTP API on Lambda (arm64, Node.js 24). The bundle is core/services/api/dist/lambda.mjs.
    const apiLogs = new logs.LogGroup(this, 'ApiLogs', { retention: logs.RetentionDays.ONE_MONTH });
    const api = new lambda.Function(this, 'Api', {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'lambda.handler',
      code: lambda.Code.fromAsset(apiDist),
      // 512 MB is the most a new AWS account allows until its Lambda quotas are raised.
      memorySize: 512,
      timeout: Duration.seconds(20),
      logGroup: apiLogs,
      environment,
    });
    if (cluster) {
      api.addToRolePolicy(
        new iam.PolicyStatement({ actions: ['dsql:DbConnectAdmin'], resources: [cluster.attrResourceArn] }),
      );
    }
    databaseUrl?.grantRead(api);
    outputs.grantRead(api);
    exportFiles.grantRead(api);

    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      defaultIntegration: new HttpLambdaIntegration('ApiIntegration', api),
    });
    const apiDomain = `${httpApi.apiId}.execute-api.${this.region}.amazonaws.com`;

    if (sites === 'cloudfront') {
      // Single-page app routing: a path with no file extension serves index.html. Only the site
      // behavior uses it, so API errors under /v1/* reach the browser unchanged.
      const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        code: cloudfront.FunctionCode.fromInline(
          "function handler(event) { var r = event.request; if (r.uri.indexOf('.') === -1) { r.uri = '/index.html'; } return r; }",
        ),
      });

      builtApps().forEach((name) => {
        // Keyed by the folder name, so adding or removing an app never remaps another app's resources.
        const key = `Site${name.replace(/(^|[^a-zA-Z0-9])([a-zA-Z0-9])/g, (_m, _sep, ch: string) => ch.toUpperCase())}`;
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
    }

    new CfnOutput(this, 'ApiUrl', { value: httpApi.apiEndpoint });
    new CfnOutput(this, 'ApiDomain', { value: apiDomain });
    new CfnOutput(this, 'OutputBucket', { value: outputs.bucketName });
    new CfnOutput(this, 'ExportBucket', { value: exportFiles.bucketName });
    if (environment['DSQL_ENDPOINT']) new CfnOutput(this, 'DsqlEndpoint', { value: environment['DSQL_ENDPOINT'] });
  }
}
