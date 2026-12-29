import cf from '@openaddresses/cloudfriend';

function topic(urgency) {
    return {
        Type: 'AWS::SNS::Topic',
        Properties: {
            DisplayName: cf.join([cf.stackName, '-alarms-', urgency]),
            TopicName: cf.join([cf.stackName, '-alarms-', urgency])
        }
    };
}

export default {
    Resources: {
        AlarmTopicHigh: topic('high'),
        AlarmTopicLow: topic('low'),
        AlarmTopicPolicy: {
            Type: 'AWS::SNS::TopicPolicy',
            Properties: {
                Topics: [cf.ref('AlarmTopicHigh'), cf.ref('AlarmTopicLow')],
                PolicyDocument: {
                    Version: '2012-10-17',
                    Statement: [{
                        Sid: 'Account',
                        Effect: 'Allow',
                        Principal: {
                            AWS: cf.join(['arn:', cf.partition, ':iam::', cf.accountId, ':root'])
                        },
                        Action: [
                            'sns:Publish',
                            'sns:Subscribe',
                            'sns:GetTopicAttributes',
                            'sns:ListSubscriptionsByTopic'
                        ],
                        Resource: [cf.ref('AlarmTopicHigh'), cf.ref('AlarmTopicLow')]
                    },{
                        Sid: 'Services',
                        Effect: 'Allow',
                        Principal: {
                            Service: [
                                'cloudwatch.amazonaws.com',
                                'events.amazonaws.com'
                            ]
                        },
                        Action: 'sns:Publish',
                        Resource: [cf.ref('AlarmTopicHigh'), cf.ref('AlarmTopicLow')],
                        Condition: {
                            StringEquals: {
                                'aws:SourceAccount': cf.accountId
                            }
                        }
                    }]
                }
            }
        }
    },
    Outputs: {
        AlarmTopicHigh: {
            Description: 'SNS Topic ARN for alarms that need an immediate response',
            Export: {
                Name: cf.join([cf.stackName, '-alarms-high'])
            },
            Value: cf.ref('AlarmTopicHigh')
        },
        AlarmTopicLow: {
            Description: 'SNS Topic ARN for alarms that can wait for working hours',
            Export: {
                Name: cf.join([cf.stackName, '-alarms-low'])
            },
            Value: cf.ref('AlarmTopicLow')
        }
    }
};
