@description('The location for the resource(s) to be deployed.')
param location string = resourceGroup().location

param env_outputs_azure_container_apps_environment_default_domain string

param env_outputs_azure_container_apps_environment_id string

resource messaging 'Microsoft.App/containerApps@2026-07-01' = {
  name: 'messaging'
  location: location
  properties: {
    environmentId: env_outputs_azure_container_apps_environment_id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: false
        targetPort: 15672
        transport: 'http'
        additionalPortMappings: [
          {
            external: false
            targetPort: 5672
            exposedPort: 1000
          }
          {
            external: false
            targetPort: 5673
            exposedPort: 2000
          }
        ]
      }
    }
    template: {
      containers: [
        {
          image: 'image:latest'
          name: 'messaging'
          env: [
            {
              name: 'FIRST'
              value: 'tcp://messaging:1000'
            }
            {
              name: 'SECOND'
              value: 'tcp://messaging:2000'
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
      }
    }
  }
}