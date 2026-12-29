import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import sinon from 'sinon';

const require = createRequire(import.meta.url);
const ecsSdk = require('@aws-sdk/client-ecs');
const ecrSdk = require('@aws-sdk/client-ecr');
const lambdaSdk = require('@aws-sdk/client-lambda');

const sourceUrl = new URL('../src/lambda-tagger.js', import.meta.url);
const sourcePath = fileURLToPath(sourceUrl);
const sourceDirectory = path.dirname(sourcePath);
const sourceCode = fs.readFileSync(sourceUrl, 'utf8');

function normalize(value) {
    return JSON.parse(JSON.stringify(value));
}

function loadLambdaTagger(env) {
    const module = { exports: {} };
    const sandbox = {
        console,
        module,
        exports: module.exports,
        process: {
            env: { ...env }
        },
        require
    };

    const wrapper = vm.runInNewContext(
        `(function (exports, require, module, __filename, __dirname, process) {${sourceCode}\n})`,
        sandbox,
        { filename: sourcePath }
    );

    wrapper(module.exports, require, module, sourcePath, sourceDirectory, sandbox.process);

    return module.exports.handler;
}

function setupTest(t, env) {
    const sandbox = sinon.createSandbox();

    t.after(() => sandbox.restore());

    return {
        ecsSend: sandbox.stub(ecsSdk.ECSClient.prototype, 'send'),
        ecrSend: sandbox.stub(ecrSdk.ECRClient.prototype, 'send'),
        lambdaSend: sandbox.stub(lambdaSdk.LambdaClient.prototype, 'send').resolves({ Functions: [] }),
        handler: loadLambdaTagger(env)
    };
}

test('reconciles active tags, sanitizes names, and removes stale legacy tags', async (t) => {
    const putImageInputs = [];
    const deleteInputs = [];
    let digestLookups = 0;

    const { ecsSend, ecrSend, handler } = setupTest(t, {
        REPOSITORIES: ' stack-cloudtak-api , '
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            return {
                clusterArns: ['tak-cluster']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            assert.equal(command.input.cluster, 'tak-cluster');

            if (!command.input.nextToken) {
                return {
                    nextToken: 'page-2',
                    serviceArns: ['arn:service/api']
                };
            }

            return {
                serviceArns: ['arn:service/worker']
            };
        }

        if (command instanceof ecsSdk.DescribeServicesCommand) {
            assert.deepEqual(normalize(command.input.services), ['arn:service/api', 'arn:service/worker']);

            return {
                services: [{
                    serviceName: 'API Prod',
                    taskDefinition: 'taskdef-api'
                }, {
                    serviceName: 'Worker',
                    taskDefinition: 'taskdef-worker'
                }]
            };
        }

        if (command instanceof ecsSdk.DescribeTaskDefinitionCommand) {
            if (command.input.taskDefinition === 'taskdef-api') {
                return {
                    taskDefinition: {
                        containerDefinitions: [{
                            image: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-cloudtak-api:release-2026',
                            name: 'Web API'
                        }, {
                            image: 'public.ecr.aws/docker/library/nginx:latest',
                            name: 'Ignored'
                        }],
                        family: 'api-family'
                    }
                };
            }

            return {
                taskDefinition: {
                    containerDefinitions: [{
                        image: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-cloudtak-api:release-2026',
                        name: 'Queue Runner'
                    }],
                    family: 'worker-family'
                }
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            if (command.input.imageIds) {
                digestLookups += 1;

                assert.deepEqual(normalize(command.input.imageIds), [{
                    imageTag: 'release-2026'
                }]);

                return {
                    imageDetails: [{
                        imageDigest: 'sha256:release'
                    }]
                };
            }

            if (!command.input.nextToken) {
                return {
                    imageDetails: [{
                        imageDigest: 'sha256:old',
                        imageTags: ['active-api-prod-web-api']
                    }, {
                        imageDigest: 'sha256:stale',
                        imageTags: ['active', 'latest']
                    }],
                    nextToken: 'page-2'
                };
            }

            return {
                imageDetails: [{
                    imageDigest: 'sha256:release',
                    imageTags: ['active-worker-queue-runner']
                }]
            };
        }

        if (command instanceof ecrSdk.BatchGetImageCommand) {
            assert.deepEqual(normalize(command.input.imageIds), [{
                imageDigest: 'sha256:release'
            }]);

            return {
                images: [{
                    imageManifest: 'manifest-release'
                }]
            };
        }

        if (command instanceof ecrSdk.PutImageCommand) {
            putImageInputs.push(command.input);
            return {};
        }

        if (command instanceof ecrSdk.BatchDeleteImageCommand) {
            deleteInputs.push(command.input.imageIds);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    const result = await handler();

    assert.deepEqual(normalize(result), {
        functions: 0,
        repositories: 1,
        removed: 1,
        services: 2,
        updated: 1
    });
    assert.equal(digestLookups, 1);
    assert.deepEqual(normalize(putImageInputs), [{
        repositoryName: 'stack-cloudtak-api',
        imageManifest: 'manifest-release',
        imageTag: 'active-api-prod-web-api'
    }]);
    assert.deepEqual(normalize(deleteInputs), [[{
        imageTag: 'active'
    }]]);
});

test('fails fast when required environment variables are missing or empty', () => {
    assert.throws(() => {
        loadLambdaTagger({});
    }, /Missing required environment variable: REPOSITORIES/);

    assert.throws(() => {
        loadLambdaTagger({
            REPOSITORIES: '   '
        });
    }, /Missing required environment variable: REPOSITORIES/);
});

test('skips updates when digest-based image references already match active tags', async (t) => {
    const batchGetCalls = [];
    const putImageCalls = [];
    const deleteCalls = [];
    const digestLookups = [];

    const { ecsSend, ecrSend, handler } = setupTest(t, {
        REPOSITORIES: 'stack-auth'
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            return {
                clusterArns: ['tak-cluster']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            return {
                serviceArns: ['arn:service/auth']
            };
        }

        if (command instanceof ecsSdk.DescribeServicesCommand) {
            return {
                services: [{
                    serviceName: 'Auth',
                    taskDefinition: 'taskdef-auth'
                }]
            };
        }

        if (command instanceof ecsSdk.DescribeTaskDefinitionCommand) {
            return {
                taskDefinition: {
                    containerDefinitions: [{
                        image: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-auth@sha256:current',
                        name: 'API'
                    }, {
                        image: '123456789012.dkr.ecr.us-east-1.amazonaws.com/ignored:latest',
                        name: 'Ignored'
                    }],
                    family: 'auth-family'
                }
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            if (command.input.imageIds) {
                digestLookups.push(command.input.imageIds);

                return {
                    imageDetails: [{
                        imageDigest: 'sha256:current'
                    }]
                };
            }

            return {
                imageDetails: [{
                    imageDigest: 'sha256:current',
                    imageTags: ['active-auth-api']
                }]
            };
        }

        if (command instanceof ecrSdk.BatchGetImageCommand) {
            batchGetCalls.push(command.input);
            return {};
        }

        if (command instanceof ecrSdk.PutImageCommand) {
            putImageCalls.push(command.input);
            return {};
        }

        if (command instanceof ecrSdk.BatchDeleteImageCommand) {
            deleteCalls.push(command.input);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    const result = await handler();

    assert.deepEqual(normalize(result), {
        functions: 0,
        repositories: 1,
        removed: 0,
        services: 1,
        updated: 0
    });
    assert.deepEqual(normalize(digestLookups), [[{
        imageDigest: 'sha256:current'
    }]]);
    assert.deepEqual(normalize(batchGetCalls), []);
    assert.deepEqual(normalize(putImageCalls), []);
    assert.deepEqual(normalize(deleteCalls), []);
});

test('deletes stale active tags in batches of one hundred', async (t) => {
    const deleteBatches = [];

    const { ecsSend, ecrSend, handler } = setupTest(t, {
        REPOSITORIES: 'stack-cloudtak-api'
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            return {
                clusterArns: ['tak-cluster']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            return {
                serviceArns: []
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            return {
                imageDetails: Array.from({ length: 101 }, (_, index) => ({
                    imageDigest: `sha256:${index}`,
                    imageTags: [`active-stale-${index}`]
                }))
            };
        }

        if (command instanceof ecrSdk.BatchDeleteImageCommand) {
            deleteBatches.push(command.input.imageIds);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    const result = await handler();

    assert.deepEqual(normalize(result), {
        functions: 0,
        repositories: 1,
        removed: 101,
        services: 0,
        updated: 0
    });
    assert.equal(deleteBatches.length, 2);
    assert.equal(deleteBatches[0].length, 100);
    assert.equal(deleteBatches[1].length, 1);
    assert.deepEqual(normalize(deleteBatches[0][0]), { imageTag: 'active-stale-0' });
    assert.deepEqual(normalize(deleteBatches[1][0]), { imageTag: 'active-stale-100' });
});

test('tags images of Lambda functions and reports images that are gone', async (t) => {
    const putImageInputs = [];
    const deleteInputs = [];
    const functionLookups = [];

    const { ecsSend, ecrSend, lambdaSend, handler } = setupTest(t, {
        REPOSITORIES: 'stack-takserver'
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            return {
                clusterArns: ['tak-cluster']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            return {
                serviceArns: []
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    lambdaSend.callsFake(async (command) => {
        if (command instanceof lambdaSdk.ListFunctionsCommand) {
            if (!command.input.Marker) {
                return {
                    Functions: [{
                        FunctionName: 'tak-server-network-prod-letsencrypt',
                        PackageType: 'Image'
                    }, {
                        FunctionName: 'stack-ecr-active',
                        PackageType: 'Zip'
                    }],
                    NextMarker: 'page-2'
                };
            }

            assert.equal(command.input.Marker, 'page-2');

            return {
                Functions: [{
                    FunctionName: 'other-repository',
                    PackageType: 'Image'
                }, {
                    FunctionName: 'expired-image',
                    PackageType: 'Image'
                }, {
                    FunctionName: 'unresolved',
                    PackageType: 'Image'
                }]
            };
        }

        if (command instanceof lambdaSdk.GetFunctionCommand) {
            functionLookups.push(command.input.FunctionName);

            if (command.input.FunctionName === 'tak-server-network-prod-letsencrypt') {
                return {
                    Code: {
                        ImageUri: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-takserver:letsencrypt-abc',
                        ResolvedImageUri: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-takserver@sha256:letsencrypt'
                    }
                };
            }

            if (command.input.FunctionName === 'expired-image') {
                return {
                    Code: {
                        ResolvedImageUri: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-takserver@sha256:expired'
                    }
                };
            }

            if (command.input.FunctionName === 'unresolved') {
                return {
                    Code: {
                        ImageUri: '123456789012.dkr.ecr.us-east-1.amazonaws.com/stack-takserver:unresolved-abc'
                    }
                };
            }

            return {
                Code: {
                    ResolvedImageUri: '123456789012.dkr.ecr.us-east-1.amazonaws.com/ignored@sha256:ignored'
                }
            };
        }

        throw new Error(`Unexpected Lambda command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            if (command.input.imageIds) {
                const [imageId] = command.input.imageIds;

                if (imageId.imageDigest === 'sha256:expired') {
                    throw Object.assign(new Error('The image requested does not exist'), {
                        name: 'ImageNotFoundException'
                    });
                }

                return {
                    imageDetails: [{
                        imageDigest: imageId.imageDigest || 'sha256:unresolved'
                    }]
                };
            }

            return {
                imageDetails: [{
                    imageDigest: 'sha256:previous',
                    imageTags: ['active-lambda-tak-server-network-prod-letsencrypt']
                }, {
                    imageDigest: 'sha256:removed',
                    imageTags: ['active-lambda-removed-function']
                }, {
                    imageDigest: 'sha256:unresolved',
                    imageTags: ['active-lambda-unresolved', 'unresolved-abc']
                }]
            };
        }

        if (command instanceof ecrSdk.BatchGetImageCommand) {
            return {
                images: [{
                    imageManifest: `manifest-${command.input.imageIds[0].imageDigest}`
                }]
            };
        }

        if (command instanceof ecrSdk.PutImageCommand) {
            putImageInputs.push(command.input);
            return {};
        }

        if (command instanceof ecrSdk.BatchDeleteImageCommand) {
            deleteInputs.push(command.input.imageIds);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    await assert.rejects(handler(), /Active tags are incomplete: function expired-image image sha256:expired/);
    assert.deepEqual(functionLookups.sort(), [
        'expired-image',
        'other-repository',
        'tak-server-network-prod-letsencrypt',
        'unresolved'
    ]);
    assert.deepEqual(normalize(putImageInputs), [{
        repositoryName: 'stack-takserver',
        imageManifest: 'manifest-sha256:letsencrypt',
        imageTag: 'active-lambda-tak-server-network-prod-letsencrypt'
    }]);
    assert.deepEqual(normalize(deleteInputs), []);
});

test('tags images of services in every cluster', async (t) => {
    const putImageInputs = [];
    const listedClusters = [];

    const { ecsSend, ecrSend, handler } = setupTest(t, {
        REPOSITORIES: 'stack-cloudtak-api,stack-coturn'
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            if (!command.input.nextToken) {
                return {
                    clusterArns: ['arn:cluster/stack'],
                    nextToken: 'page-2'
                };
            }

            return {
                clusterArns: ['arn:cluster/stack-coturn', 'arn:cluster/empty']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            listedClusters.push(command.input.cluster);

            if (command.input.cluster === 'arn:cluster/empty') {
                return {
                    serviceArns: []
                };
            }

            return {
                serviceArns: [`${command.input.cluster}/service`]
            };
        }

        if (command instanceof ecsSdk.DescribeServicesCommand) {
            const coturn = command.input.cluster === 'arn:cluster/stack-coturn';

            return {
                services: [{
                    serviceName: coturn ? 'coturn' : 'api',
                    taskDefinition: coturn ? 'taskdef-coturn' : 'taskdef-api'
                }]
            };
        }

        if (command instanceof ecsSdk.DescribeTaskDefinitionCommand) {
            const coturn = command.input.taskDefinition === 'taskdef-coturn';

            return {
                taskDefinition: {
                    containerDefinitions: [{
                        image: `123456789012.dkr.ecr.us-east-1.amazonaws.com/${coturn ? 'stack-coturn' : 'stack-cloudtak-api'}:abc`,
                        name: 'api'
                    }]
                }
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            if (command.input.imageIds) {
                return {
                    imageDetails: [{
                        imageDigest: `sha256:${command.input.repositoryName}`
                    }]
                };
            }

            return {
                imageDetails: []
            };
        }

        if (command instanceof ecrSdk.BatchGetImageCommand) {
            return {
                images: [{
                    imageManifest: `manifest-${command.input.repositoryName}`
                }]
            };
        }

        if (command instanceof ecrSdk.PutImageCommand) {
            putImageInputs.push(command.input);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    const result = await handler();

    assert.deepEqual(normalize(result), {
        functions: 0,
        repositories: 2,
        removed: 0,
        services: 2,
        updated: 2
    });
    assert.deepEqual(listedClusters, ['arn:cluster/stack', 'arn:cluster/stack-coturn', 'arn:cluster/empty']);
    assert.deepEqual(normalize(putImageInputs), [{
        repositoryName: 'stack-cloudtak-api',
        imageManifest: 'manifest-stack-cloudtak-api',
        imageTag: 'active-api-api'
    }, {
        repositoryName: 'stack-coturn',
        imageManifest: 'manifest-stack-coturn',
        imageTag: 'active-coturn-api'
    }]);
});

test('keeps tagging when a service or repository fails and reports the failure', async (t) => {
    const putImageInputs = [];
    const deleteInputs = [];

    const { ecsSend, ecrSend, handler } = setupTest(t, {
        REPOSITORIES: 'stack-auth,stack-cloudtak-api,stack-frontend'
    });

    ecsSend.callsFake(async (command) => {
        if (command instanceof ecsSdk.ListClustersCommand) {
            return {
                clusterArns: ['tak-cluster']
            };
        }

        if (command instanceof ecsSdk.ListServicesCommand) {
            return {
                serviceArns: ['arn:service/auth', 'arn:service/api']
            };
        }

        if (command instanceof ecsSdk.DescribeServicesCommand) {
            return {
                services: [{
                    serviceName: 'auth',
                    taskDefinition: 'taskdef-auth'
                }, {
                    serviceName: 'api',
                    taskDefinition: 'taskdef-api'
                }]
            };
        }

        if (command instanceof ecsSdk.DescribeTaskDefinitionCommand) {
            const repository = command.input.taskDefinition === 'taskdef-auth' ? 'stack-auth' : 'stack-cloudtak-api';

            return {
                taskDefinition: {
                    containerDefinitions: [{
                        image: `123456789012.dkr.ecr.us-east-1.amazonaws.com/${repository}:abc`,
                        name: 'api'
                    }]
                }
            };
        }

        throw new Error(`Unexpected ECS command: ${command.constructor.name}`);
    });

    ecrSend.callsFake(async (command) => {
        if (command instanceof ecrSdk.DescribeImagesCommand) {
            if (command.input.imageIds) {
                if (command.input.repositoryName === 'stack-auth') {
                    throw Object.assign(new Error('The image requested does not exist'), {
                        name: 'ImageNotFoundException'
                    });
                }

                return {
                    imageDetails: [{
                        imageDigest: 'sha256:api'
                    }]
                };
            }

            if (command.input.repositoryName === 'stack-frontend') {
                throw new Error('Throttled');
            }

            return {
                imageDetails: [{
                    imageDigest: 'sha256:stale',
                    imageTags: [`active-stale-${command.input.repositoryName}`]
                }]
            };
        }

        if (command instanceof ecrSdk.BatchGetImageCommand) {
            return {
                images: [{
                    imageManifest: 'manifest-api'
                }]
            };
        }

        if (command instanceof ecrSdk.PutImageCommand) {
            putImageInputs.push(command.input);
            return {};
        }

        if (command instanceof ecrSdk.BatchDeleteImageCommand) {
            deleteInputs.push(command.input);
            return {};
        }

        throw new Error(`Unexpected ECR command: ${command.constructor.name}`);
    });

    await assert.rejects(handler(), (error) => {
        assert.match(error.message, /service auth image .*stack-auth:abc/);
        assert.match(error.message, /repository stack-frontend/);
        return true;
    });

    assert.deepEqual(normalize(putImageInputs), [{
        repositoryName: 'stack-cloudtak-api',
        imageManifest: 'manifest-api',
        imageTag: 'active-api-api'
    }]);
    assert.deepEqual(normalize(deleteInputs), [{
        repositoryName: 'stack-cloudtak-api',
        imageIds: [{
            imageTag: 'active-stale-stack-cloudtak-api'
        }]
    }]);
});
