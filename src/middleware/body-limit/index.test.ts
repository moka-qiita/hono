import { bodyLimit } from '.'
import { Hono } from '../../hono'

const buildRequestInit = (init: RequestInit = {}): RequestInit & { duplex: 'half' } => {
  const headers: Record<string, string> = {
    'Content-Type': 'text/plain',
  }
  if (typeof init.body === 'string') {
    headers['Content-Length'] = init.body.length.toString()
  }
  return {
    method: 'POST',
    headers,
    body: null,
    ...init,
    duplex: 'half',
  }
}

describe('Body Limit Middleware', () => {
  let app: Hono

  const exampleText = 'hono is so hot' // 14byte
  const exampleText2 = 'hono is so hot and cute' // 23byte

  beforeEach(() => {
    app = new Hono()
    app.use('*', bodyLimit({ maxSize: 14 }))
    app.get('/', (c) => c.text('index'))
    app.post('/body-limit-15byte', async (c) => {
      return c.text(await c.req.raw.text())
    })
  })

  describe('GET request', () => {
    it('should return 200 response', async () => {
      const res = await app.request('/')
      expect(res).not.toBeNull()
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('index')
    })
  })

  describe('POST request', () => {
    describe('string body', () => {
      it('should return 200 response', async () => {
        const res = await app.request('/body-limit-15byte', buildRequestInit({ body: exampleText }))

        expect(res).not.toBeNull()
        expect(res.status).toBe(200)
        expect(await res.text()).toBe(exampleText)
      })

      it('should return 413 response', async () => {
        const res = await app.request(
          '/body-limit-15byte',
          buildRequestInit({ body: exampleText2 })
        )

        expect(res).not.toBeNull()
        expect(res.status).toBe(413)
        expect(await res.text()).toBe('Payload Too Large')
      })
    })

    describe('ReadableStream body', () => {
      it('should return 200 response', async () => {
        const contents = ['a', 'b', 'c']
        const stream = new ReadableStream({
          start(controller) {
            while (contents.length) {
              controller.enqueue(new TextEncoder().encode(contents.shift() as string))
            }
            controller.close()
          },
        })
        const res = await app.request('/body-limit-15byte', buildRequestInit({ body: stream }))

        expect(res).not.toBeNull()
        expect(res.status).toBe(200)
        expect(await res.text()).toBe('abc')
      })

      it('should pass a body sent in many tiny chunks', async () => {
        const app = new Hono()
        app.use('*', bodyLimit({ maxSize: 10000 }))
        app.post('/', async (c) => c.text(String((await c.req.text()).length)))
        const stream = new ReadableStream({
          start(controller) {
            for (let i = 0; i < 10000; i++) {
              controller.enqueue(new Uint8Array([120]))
            }
            controller.close()
          },
        })
        const res = await app.request('/', buildRequestInit({ body: stream }))

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('10000')
      })

      it('should return 413 response', async () => {
        const readSpy = vi.fn().mockImplementation(() => {
          return {
            done: false,
            value: new TextEncoder().encode(exampleText),
          }
        })
        const stream = new ReadableStream()
        vi.spyOn(stream, 'getReader').mockReturnValue({
          read: readSpy,
        } as unknown as ReadableStreamDefaultReader)
        const res = await app.request('/body-limit-15byte', buildRequestInit({ body: stream }))

        expect(res).not.toBeNull()
        expect(res.status).toBe(413)
        expect(readSpy).toHaveBeenCalledTimes(2)
        expect(await res.text()).toBe('Payload Too Large')
      })
    })
  })

  describe('custom error handler', () => {
    beforeEach(() => {
      app = new Hono()
      app.post(
        '/text-limit-15byte-custom',
        bodyLimit({
          maxSize: 15,
          onError: (c) => {
            return c.text('no', 413)
          },
        }),
        (c) => {
          return c.text('yes')
        }
      )
    })

    it('should return the custom error handler', async () => {
      const res = await app.request(
        '/text-limit-15byte-custom',
        buildRequestInit({ body: exampleText2 })
      )

      expect(res).not.toBeNull()
      expect(res.status).toBe(413)
      expect(await res.text()).toBe('no')
    })
  })

  describe('Transfer-Encoding and Content-Length headers', () => {
    beforeEach(() => {
      app = new Hono()
      app.use('*', bodyLimit({ maxSize: 10 }))
      app.post('/test', async (c) => {
        return c.text(await c.req.text())
      })
    })

    it('should prioritize Transfer-Encoding over Content-Length', async () => {
      // Create a chunked body that exceeds the limit
      const largeContent = 'this is a large content that exceeds 10 bytes'
      const chunks = [largeContent.slice(0, 20), largeContent.slice(20)]

      const stream = new ReadableStream({
        start(controller) {
          chunks.forEach((chunk) => {
            controller.enqueue(new TextEncoder().encode(chunk))
          })
          controller.close()
        },
      })

      const res = await app.request('/test', {
        method: 'POST',
        headers: {
          'Content-Length': '5', // Small content-length (bypass attempt)
          'Transfer-Encoding': 'chunked', // But chunked encoding with large content
        },
        body: stream,
        duplex: 'half',
      } as RequestInit)

      // Should reject based on actual chunked content size, not Content-Length
      expect(res.status).toBe(413)
    })

    it('should handle only Content-Length header correctly', async () => {
      const smallContent = 'small'
      const res = await app.request('/test', buildRequestInit({ body: smallContent }))

      expect(res.status).toBe(200)
      expect(await res.text()).toBe(smallContent)
    })

    it('should handle only Transfer-Encoding header correctly', async () => {
      const content = 'test'
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(content))
          controller.close()
        },
      })

      const res = await app.request('/test', {
        method: 'POST',
        headers: {
          'Transfer-Encoding': 'chunked',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit)

      expect(res.status).toBe(200)
      expect(await res.text()).toBe(content)
    })
  })

  describe('chunked body bypass scenarios', () => {
    const handler = vi.fn()

    const buildOversizedRequestInit = (): RequestInit & { duplex: 'half' } => ({
      method: 'POST',
      headers: { 'Transfer-Encoding': 'chunked' },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('1234'))
          controller.enqueue(new TextEncoder().encode('5678901234567890'))
          controller.close()
        },
      }),
      duplex: 'half',
    })

    beforeEach(() => {
      handler.mockReset()
      app = new Hono()
      app.use('*', bodyLimit({ maxSize: 8 }))
      app.post('/no-read', (c) => {
        handler()
        return c.text('NO-READ-OK')
      })
      app.post('/partial-read', async (c) => {
        handler()
        const reader = c.req.raw.body?.getReader()
        const chunk = reader ? await reader.read() : { value: undefined }
        return c.text(new TextDecoder().decode(chunk.value))
      })
      app.post('/swallow-error', async (c) => {
        handler()
        const body = c.req.raw.body
        if (!body) {
          return c.text('no body')
        }
        const reader = body.getReader()
        let seen = ''
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) {
              break
            }
            seen += new TextDecoder().decode(value)
          }
        } catch {
          // intentionally swallow read errors
        }
        return c.text(`processed:${seen}`)
      })
    })

    it('should reject when handler does not read the body', async () => {
      const res = await app.request('/no-read', buildOversizedRequestInit())
      expect(res.status).toBe(413)
      expect(handler).not.toHaveBeenCalled()
    })

    it('should reject when handler reads only the first chunk', async () => {
      const res = await app.request('/partial-read', buildOversizedRequestInit())
      expect(res.status).toBe(413)
      expect(handler).not.toHaveBeenCalled()
    })

    it('should reject when handler swallows body read errors', async () => {
      const res = await app.request('/swallow-error', buildOversizedRequestInit())
      expect(res.status).toBe(413)
      expect(handler).not.toHaveBeenCalled()
    })
  })

  describe('lazy Request construction', () => {
    const createLazyRequest = (
      path: string,
      init: {
        method?: string
        headers?: Record<string, string>
        body?: string | ReadableStream<Uint8Array> | null
      } = {}
    ) => {
      const url = `http://localhost${path}`
      const method = init.method ?? 'GET'
      const headers = new Headers(init.headers)
      const rawBody = init.body ?? null

      let requestBuildCount = 0
      let cachedRequest: Request | undefined

      const getRequestCache = (): Request => {
        if (!cachedRequest) {
          requestBuildCount += 1
          const reqInit: RequestInit & { duplex?: 'half' } = {
            method,
            headers,
          }
          if (method !== 'GET' && method !== 'HEAD' && rawBody !== null) {
            reqInit.body = rawBody
            reqInit.duplex = 'half'
          }
          cachedRequest = new Request(url, reqInit)
        }
        return cachedRequest
      }

      const readTextWithoutBuildingRequest = async (): Promise<string> => {
        if (rawBody === null) {
          return ''
        }
        if (typeof rawBody === 'string') {
          return rawBody
        }
        return await new Response(rawBody).text()
      }

      const req = Object.create(Request.prototype) as Request
      Object.defineProperties(req, {
        url: { get: () => url },
        method: { get: () => method },
        headers: { get: () => headers },
        body: {
          get: () => getRequestCache().body,
        },
        text: {
          value: () => readTextWithoutBuildingRequest(),
        },
        arrayBuffer: {
          value: async () =>
            new TextEncoder().encode(await readTextWithoutBuildingRequest()).buffer,
        },
      })

      return {
        req,
        getRequestBuildCount: () => requestBuildCount,
      }
    }

    const createStream = (chunks: string[]): ReadableStream<Uint8Array> =>
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(new TextEncoder().encode(chunk))
          }
          controller.close()
        },
      })

    beforeEach(() => {
      app = new Hono()
      app.use('*', bodyLimit({ maxSize: 14 }))
      app.get('/get', (c) => c.text('get-ok'))
      app.get('/head', (c) => c.text('head-ok'))
      app.post('/no-read', (c) => c.text('no-read-ok'))
      app.post('/read', async (c) => c.text(await c.req.text()))
    })

    describe('GET requests', () => {
      it('should not build Request when Content-Length is absent', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/get', { method: 'GET' })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('get-ok')
        expect(getRequestBuildCount()).toBe(0)
      })

      it('should not build Request or reject when Content-Length exceeds maxSize', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/get', {
          method: 'GET',
          headers: { 'Content-Length': '9999' },
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('get-ok')
        expect(getRequestBuildCount()).toBe(0)
      })

      it('should not build Request when Transfer-Encoding is chunked', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/get', {
          method: 'GET',
          headers: { 'Transfer-Encoding': 'chunked' },
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('get-ok')
        expect(getRequestBuildCount()).toBe(0)
      })
    })

    describe('HEAD requests', () => {
      it('should not build Request when Content-Length is absent', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/head', { method: 'HEAD' })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(getRequestBuildCount()).toBe(0)
      })

      it('should not build Request or reject when Content-Length exceeds maxSize', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/head', {
          method: 'HEAD',
          headers: { 'Content-Length': '9999' },
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(getRequestBuildCount()).toBe(0)
      })
    })

    describe('POST requests with Content-Length', () => {
      it('should not build Request when within limit and handler does not read body', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/no-read', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': String(exampleText.length),
          },
          body: exampleText,
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('no-read-ok')
        expect(getRequestBuildCount()).toBe(0)
      })

      it('should not build Request when within limit and handler reads body', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': String(exampleText.length),
          },
          body: exampleText,
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe(exampleText)
        expect(getRequestBuildCount()).toBe(0)
      })

      it('should return 413 without building Request when Content-Length exceeds maxSize', async () => {
        const { req, getRequestBuildCount } = createLazyRequest('/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': String(exampleText2.length),
          },
          body: exampleText2,
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(413)
        expect(await res.text()).toBe('Payload Too Large')
        expect(getRequestBuildCount()).toBe(0)
      })
    })

    describe('POST requests with Transfer-Encoding: chunked', () => {
      it('should return 200 and preserve body when within limit', async () => {
        const res = await app.request('/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Transfer-Encoding': 'chunked',
          },
          body: createStream(['hono ', 'is ', 'so hot']),
          duplex: 'half',
        } as RequestInit)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe(exampleText)
      })

      it('should return 413 when exceeding limit', async () => {
        const { req } = createLazyRequest('/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Transfer-Encoding': 'chunked',
          },
          body: createStream(['hono is so hot', ' and cute']),
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(413)
        expect(await res.text()).toBe('Payload Too Large')
      })
    })

    describe('POST requests with empty body and no length headers', () => {
      it('should return 200 when Content-Length and Transfer-Encoding are absent and body is null', async () => {
        const { req } = createLazyRequest('/no-read', {
          method: 'POST',
          body: null,
        })
        const res = await app.fetch(req)

        expect(res.status).toBe(200)
        expect(await res.text()).toBe('no-read-ok')
      })
    })
  })
})
