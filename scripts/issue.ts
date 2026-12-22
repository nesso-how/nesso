import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { NessoError } from '@nesso-how/errors'

const usage =
  'Usage: pnpm issue --title TITLE --body-file FILE --type TYPE --priority PRIORITY --label LABEL [--label LABEL...]'

type Named = { id: string; name: string }

const graphql = <T>(query: string, variables: Record<string, unknown>): T => {
  const output = execFileSync('gh', ['api', 'graphql', '--input', '-'], {
    input: JSON.stringify({ query, variables }),
    encoding: 'utf8',
  })
  return JSON.parse(output).data as T
}

const names = (items: Named[]) => items.map(({ name }) => name).join(', ')

const find = (items: Named[], name: string, path: string) => {
  const item = items.find((entry) => entry.name === name)
  if (!item)
    throw new NessoError([{ path, message: `unknown ${name}, expected one of: ${names(items)}` }])
  return item.id
}

try {
  const { values } = parseArgs({
    options: {
      title: { type: 'string' },
      'body-file': { type: 'string' },
      type: { type: 'string' },
      priority: { type: 'string' },
      label: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const { repository, organization } = graphql<{
    repository: { id: string; labels: { nodes: Named[] } }
    organization: {
      issueTypes: { nodes: Named[] }
      issueFields: { nodes: (Named & { options?: Named[] })[] }
    }
  }>(
    `
      {
        repository(owner: "nesso-how", name: "nesso") {
          id
          labels(first: 100) {
            nodes {
              id
              name
            }
          }
        }
        organization(login: "nesso-how") {
          issueTypes(first: 20) {
            nodes {
              id
              name
            }
          }
          issueFields(first: 20) {
            nodes {
              ... on IssueFieldSingleSelect {
                id
                name
                options {
                  id
                  name
                }
              }
            }
          }
        }
      }
    `,
    {},
  )
  const field = organization.issueFields.nodes.find(({ name }) => name === 'Priority')
  if (!field?.options)
    throw new NessoError([{ path: 'priority', message: 'missing Priority issue field' }])
  if (values.help) {
    console.log(`${usage}

Create a nesso-how/nesso issue. Allowed values, fetched from GitHub:

--type      ${names(organization.issueTypes.nodes)}
--priority  ${names(field.options)}
--label     ${names(repository.labels.nodes)}
--help, -h  Show this help.`)
    process.exit()
  }
  const { title, type, priority, label: labels } = values
  const bodyFile = values['body-file']
  if (!title || !bodyFile || !type || !priority || !labels?.length)
    throw new NessoError([{ path: '', message: usage }])

  const { createIssue } = graphql<{ createIssue: { issue: { url: string } } }>(
    `
      mutation ($input: CreateIssueInput!) {
        createIssue(input: $input) {
          issue {
            url
          }
        }
      }
    `,
    {
      input: {
        repositoryId: repository.id,
        title,
        body: readFileSync(bodyFile, 'utf8'),
        labelIds: labels.map((name) => find(repository.labels.nodes, name, 'label')),
        issueTypeId: find(organization.issueTypes.nodes, type, 'type'),
        issueFields: [
          { fieldId: field.id, singleSelectOptionId: find(field.options, priority, 'priority') },
        ],
      },
    },
  )
  console.log(createIssue.issue.url)
} catch (unknownError) {
  console.error(unknownError instanceof Error ? unknownError.message : unknownError)
  process.exit(1)
}
