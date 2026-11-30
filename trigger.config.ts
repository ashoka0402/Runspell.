import { defineConfig } from '@trigger.dev/sdk';
export default defineConfig({project:process.env.TRIGGER_PROJECT_REF??'configure-development-project',dirs:['./trigger'],maxDuration:300,retries:{enabledInDev:false,default:{maxAttempts:1,minTimeoutInMs:1000,maxTimeoutInMs:1000,factor:1,randomize:false}}});
