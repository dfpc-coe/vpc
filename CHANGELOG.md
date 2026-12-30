# CHANGELOG

## Emoji Cheatsheet
- :pencil2: doc updates
- :bug: when fixing a bug
- :rocket: when making general improvements
- :white_check_mark: when adding tests
- :arrow_up: when upgrading dependencies
- :tada: when adding new features

## Version History

### Pending Release

### v2.22.2

- :rocket: Allow Lambda functions of the account to pull from the `-takserver` repository, which now also holds the tak-infra Let's Encrypt Lambda image

### v2.22.1

- :bug: Give each alarm SNS Topic its own policy, as SNS rejects a policy statement that names more than one topic and the `v2.22.0` stack update rolled back

### v2.22.0

- :tada: Add `-alarms-high` and `-alarms-low` SNS Topics, exported under those names, for alarms that do not belong to a single service. CloudWatch Alarms and EventBridge rules of the account can publish to them
- :rocket: The active tagger keeps tagging when a service, function or repository fails, leaves stale tags in place where its view is incomplete, and then fails the run. A failed run raises the `-ecr-active-errors` alarm on the low urgency topic

### v2.21.0

- :bug: The active tagger covers the `-coturn` repository and the ECS services of every cluster, so the coturn image is no longer expired while in use
- :bug: Create the private subnets after the IPv6 CIDR block is associated, which could fail the creation of a new stack
- :rocket: Retain the NAT Gateway Elastic IPs when they are replaced or the stack is deleted, as they may be allowlisted by external parties
- :rocket: Block public access on the ELB log bucket

### v2.20.0

- :rocket: The active tagger also tags images used by Lambda functions (`active-lambda-<function>`) in the stack's ECR repositories, so the lifecycle policy no longer expires them

### v2.19.0

- :tada: Add a private Hosted Zone for `ldap.<HostedZoneName>`, associated with the VPC and exported as `-ldap-hosted-zone-id`, so the internal LDAP record no longer has to be published in the public Hosted Zone. Inside the VPC the name resolves from this zone as soon as it exists - deploy the auth-infra release that writes the record to it immediately afterwards

### v2.18.0

- :tada: Add a `-frontend` ECR Repository for the COTAK frontend image, covered by the active tagger
- :tada: Add an `ACMRoot` certificate covering the apex hosted zone name, exported as `-acm-root`
- :bug: Restore the original `-acm` certificate, which could not be replaced while imported, and mark it deprecated

### v2.17.0

- :tada: Add a shared Fargate Batch Compute Environment and its Security Group, exported as `-batch-compute-environment` and `-batch-sg` for consumer stacks' job queues

### v2.16.0

- :tada: Export NAT Gateway Elastic IPs as `-nat-ip-a` and `-nat-ip-b` for static egress allowlisting
- :rocket: Route private subnet S3 traffic through the S3 Gateway Endpoint instead of the NAT Gateways

### v2.15.0

- :tada: Add CloudFormation Service Role export for delegated stack deployments

### v2.14.0

- :tada: Add COTURN ECR Repository

### v2.13.0

- :tada: Add CloudTAK-DJI ECR Repository

### v2.12.1

- :bug: Excempt Tasks from lifecycle policy

### v2.12.0

- :rocket: Add LifeCycle policy to delete old images in ECR

### v2.11.0

- :rocket: Export CIDR IPv6 Blocks

### v2.10.0

- :bug: Update Lambda Access to ECR Policy

### v2.9.0

- :rocket: Include Root in ACM

### v2.8.0

- :rocket: Introduce Principal Limits for ECR
- :rocket: Enable KMS Key Rotation

### v2.7.0

- :tada: Introduce ACM

### v2.6.0

- :tada: Introduce top level ECR Repositorie for child stacks

### v2.5.0

- :rocket: Add top level KMS Key for encrypting logs & performance metrics

### v2.4.0

- :rocket: Associate self with myApplication

### v2.3.0

- :rocket: Setup a container for AWS myApplication

### v2.2.0

- :rocket: Enable `enhanced` container insights

### v2.1.1

- :arrow_up: Update Core Linting Deps

### v2.1.0

- :rocket: Include ELB Logs Bucket
- :rocket: Include ECS Cluster

### v2.0.0

- BREAKING: Change expected prefix to `tak-vpc`

### v1.7.0

- :rocket: Include Hosted Zone information at root VPC Level

### v1.6.0

- :rocket: Expose a NGW per AG to improve resiliency in case of an AG outage

### v1.5.0

- :tada: Add preliminary IPv6 support for VPC (Private Subnets) - note to deploy the Subnet A/B value of `AssignIpv6AddressOnCreation` must be commented out, deployed and then deployed again with the comment removed

### v1.4.0

- :tada: Add preliminary IPv6 support for VPC - note to deploy the Subnet A/B value of `AssignIpv6AddressOnCreation` must be commented out, deployed and then deployed again with the comment removed

### v1.3.0

- :rocket: Update deps & ESLint Config

### v1.2.0

- :tada: Add EC2 Instance Connect Endpoint

### v1.1.0

- :rocket: Add Release Action

### v1.0.0

- :rocket: Initial Release

