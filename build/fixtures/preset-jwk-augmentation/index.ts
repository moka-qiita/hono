import { jwk } from 'hono/jwk'
import { jwt } from 'hono/jwt'
import { Hono } from 'hono/quick'

const app = new Hono()

app.use(
  '/auth/*',
  jwk({
    jwks_uri: 'https://example.com/.well-known/jwks.json',
    alg: ['RS256'],
  })
)
app.use('/auth/*', jwt({ secret: 'secret', alg: 'HS256' }))

app.get('/auth/me', (c) => {
  const payload: unknown = c.get('jwtPayload')
  const payloadProp: unknown = c.var.jwtPayload
  return c.json({ payload: !!payload, payloadProp: !!payloadProp })
})

export type AppType = typeof app
