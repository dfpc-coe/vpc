import cf from '@openaddresses/cloudfriend';
import VPC from './lib/vpc.js';
import KMS from './lib/kms.js';
import Connect from './lib/connect.js';
import ECR from './lib/ecr.js';
import ECRLambda from './lib/ecr-lambda.js';
import ELBLogs from './lib/elb-logs.js';
import ECSCluster from './lib/ecs-cluster.js';
import ACM from './lib/acm.js';
import CloudFormation from './lib/cloudformation.js';
import Batch from './lib/batch.js';
import Alarms from './lib/alarms.js';

export default cf.merge({
    Description: 'Template for @tak-ps/vpc',
    Parameters: {
        GitSha: {
            Description: 'GitSha that is currently being deployed',
            Type: 'String'
        },
        HostedZoneID: {
            Description: 'Each VPC is designed to support a TAK environment on a single Hosted Zone',
            Type: 'String'
        },
        HostedZoneName: {
            Description: 'Each VPC is designed to support a TAK environment on a single Hosted Zone',
            Type: 'String'
        },
        Environment: {
            Description: 'StackName postfix of the environment - IE "dev", "staging", "prod"',
            Type: 'String',
            Default: 'cotak-prod'
        }
    },
    Resources: {
        Application: {
            Type: 'AWS::ServiceCatalogAppRegistry::Application',
            Properties: {
                Name: cf.ref('Environment'),
                Description: 'TAK Server Application Stack'
            }
        },
        LDAPHostedZone: {
            Type: 'AWS::Route53::HostedZone',
            Properties: {
                Name: cf.join(['ldap.', cf.ref('HostedZoneName')]),
                HostedZoneConfig: {
                    Comment: cf.join(' ', [cf.stackName, 'Private zone for the internal LDAP name'])
                },
                VPCs: [{
                    VPCId: cf.ref('VPC'),
                    VPCRegion: cf.region
                }]
            }
        },
        ApplicationAssociation: {
            Type: 'AWS::ServiceCatalogAppRegistry::ResourceAssociation',
            DependsOn: 'Application',
            Properties: {
                Application: cf.getAtt('Application', 'Arn'),
                Resource: cf.stackId,
                ResourceType: 'CFN_STACK'
            }
        }
    },
    Outputs: {
        ApplicationARN: {
            Description: 'Service Catalog Application ID',
            Export: {
                Name: cf.join([cf.stackName, '-application'])
            },
            Value: cf.ref('Application')
        },
        HostedZoneName: {
            Description: 'HostedZoneName for TAK Deployment',
            Export: {
                Name: cf.join([cf.stackName, '-hosted-zone-name'])
            },
            Value: cf.ref('HostedZoneName')
        },
        HostedZoneID: {
            Description: 'HostedZoneID for TAK Deployment',
            Export: {
                Name: cf.join([cf.stackName, '-hosted-zone-id'])
            },
            Value: cf.ref('HostedZoneID')
        },
        LDAPHostedZoneID: {
            Description: 'Private HostedZoneID for the ldap name, resolvable only inside the VPC',
            Export: {
                Name: cf.join([cf.stackName, '-ldap-hosted-zone-id'])
            },
            Value: cf.ref('LDAPHostedZone')
        }
    }
}, VPC, KMS, Connect, ELBLogs, ECSCluster, ECR, ECRLambda, ACM, CloudFormation, Batch, Alarms);
