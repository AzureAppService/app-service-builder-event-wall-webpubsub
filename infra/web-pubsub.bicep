@description('Globally unique name of the dedicated Web PubSub resource.')
param name string

param location string = resourceGroup().location

@description('System-assigned managed identity principal (object) ID of the Builder app.')
param principalId string

var roleName = 'Event Wall Web PubSub - ${uniqueString(resourceGroup().id, name)}'

resource service 'Microsoft.SignalRService/webPubSub@2024-03-01' = {
  name: name
  location: location
  sku: {
    name: 'Free_F1'
    capacity: 1
  }
  properties: {
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource wallRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, name, 'event-wall-web-pubsub')
  properties: {
    roleName: roleName
    description: 'Issue Web PubSub client tokens, allow clients to connect, and broadcast to a hub.'
    type: 'CustomRole'
    assignableScopes: [
      resourceGroup().id
    ]
    permissions: [
      {
        actions: []
        notActions: []
        dataActions: [
          'Microsoft.SignalRService/WebPubSub/clientConnection/generateToken/action'
          'Microsoft.SignalRService/WebPubSub/clientConnection/write'
          'Microsoft.SignalRService/WebPubSub/hub/send/action'
        ]
        notDataActions: []
      }
    ]
  }
}

resource wallGrant 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: service
  name: guid(service.id, principalId, wallRole.id)
  properties: {
    principalId: principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: wallRole.id
  }
}

output endpoint string = 'https://${service.properties.hostName}'
