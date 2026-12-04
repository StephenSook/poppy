// CDK entry. Deploys to the poppy-prod account in us-east-1 (CDK_DEFAULT_ACCOUNT comes from the
// active AWS profile, for example --profile poppy-prod).
import { App } from 'aws-cdk-lib';
import { PlatformStack } from '../lib/poppy-stack.ts';

const app = new App();
new PlatformStack(app, 'poppy', {
  env: { account: process.env['CDK_DEFAULT_ACCOUNT'], region: 'us-east-1' },
  description: 'poppy: blind-vote arena (Kiroween 2026)',
});
