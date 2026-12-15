/**
 * dsh-prompt-optimizer — host half.
 *
 * Registers one local HTTP route under the DSH web server. The client button
 * posts the current composer draft to it; the host resolves the already
 * configured model route for the session and rewrites the draft through
 * `ctx.llm.stream()` — no extra API key or credential is required.
 */

const ROUTE_PREFIX = '/dsh-prompt-optimizer'
const MAX_DRAFT_CHARS = 8000
const MIN_RESULT_UNITS = 120
const MAX_RESULT_UNITS = 1200
const TIMEOUT_MS = 60_000
const MAX_TOKENS = 8192
const TEMPERATURE = 0.3
const MAX_BODY_BYTES = 64 * 1024

const SECTION_NAMES = [
  '角色定位', '任务目标', '输入材料', '输出格式与结构', '内容要求', '风格语气', '约束与排除项', '成功标准',
  'Role', 'Objective', 'Goal', 'Task', 'Input', 'Inputs', 'Input materials', 'Output format', 'Format',
  'Content requirements', 'Requirements', 'Style', 'Tone', 'Constraints', 'Exclusions', 'Success criteria',
  'Acceptance criteria', 'Deliverable', 'Context',
]

export const name = 'dsh-prompt-optimizer'

export function apply(ctx) {
  try {
    ctx.inject(['webServer'], (child) => {
      try {
        child.effect(
          () => child.webServer.register({
            kind: 'prefix',
            path: ROUTE_PREFIX,
            handler: (req, res) => handleRequest(ctx, req, res),
          }),
          'dsh-prompt-optimizer: http route',
        )
      } catch (error) {
        logWarn(ctx, `route unavailable: ${errorText(error)}`)
      }
    })
  } catch (error) {
    logWarn(ctx, `route unavailable: ${errorText(error)}`)
  }
}

async function handleRequest(ctx, req, res) {
  try {
    if (req.method !== 'POST') {
      return sendJson(res, 405, { ok: false, code: 'method-not-allowed', error: 'POST required' })
    }
    let body
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES)
    } catch {
      return sendJson(res, 400, { ok: false, code: 'bad-request', error: 'invalid request body' })
    }
    const draft = typeof body?.draft === 'string' ? body.draft : ''
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (!draft.trim()) {
      return sendJson(res, 400, { ok: false, code: 'empty', error: 'draft is empty' })
    }
    if (draft.length > MAX_DRAFT_CHARS) {
      return sendJson(res, 400, { ok: false, code: 'too-long', error: `draft exceeds ${MAX_DRAFT_CHARS} characters` })
    }

    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') {
      return sendJson(res, 503, { ok: false, code: 'no-model', error: 'model service unavailable' })
    }
    const selection = resolveSelection(ctx, sessionId)
    if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') {
      return sendJson(res, 503, { ok: false, code: 'no-model', error: 'no model route configured' })
    }

    const isZh = detectChinese(draft)
    const structured = detectStructured(draft)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    let text = ''
    let finish
    try {
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(typeof selection.reasoningEffort === 'string' && selection.reasoningEffort
          ? { reasoningEffort: selection.reasoningEffort }
          : {}),
        temperature: TEMPERATURE,
        maxTokens: MAX_TOKENS,
        system: buildSystemPrompt(isZh, structured),
        messages: [
          {
            role: 'user',
            content: [{
              type: 'text',
              text: isZh
                ? `下面 <<<DRAFT 与 DRAFT>>> 之间是需要优化的提示词草稿：\n\n<<<DRAFT\n${draft}\nDRAFT>>>`
                : `The prompt draft to optimize is between <<<DRAFT and DRAFT>>> below:\n\n<<<DRAFT\n${draft}\nDRAFT>>>`,
            }],
          },
        ],
        signal: controller.signal,
      })
      for await (const chunk of stream) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          text += chunk.text
        } else if (chunk?.type === 'finish') {
          finish = chunk.reason
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return sendJson(res, 504, { ok: false, code: 'timeout', error: 'model request timed out' })
      }
      logWarn(ctx, `model call failed: ${errorText(error)}`)
      return sendJson(res, 502, { ok: false, code: 'model-failed', error: 'model request failed' })
    } finally {
      clearTimeout(timer)
    }

    if (controller.signal.aborted) {
      return sendJson(res, 504, { ok: false, code: 'timeout', error: 'model request timed out' })
    }
    if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
      return sendJson(res, 502, { ok: false, code: 'model-failed', error: 'model request failed' })
    }
    if (finish && finish.kind === 'max-tokens') {
      return sendJson(res, 502, { ok: false, code: 'truncated', error: 'model output was truncated' })
    }

    const cleaned = cleanResult(text)
    if (!cleaned) {
      return sendJson(res, 502, { ok: false, code: 'empty-result', error: 'model returned no text' })
    }
    if (countUnits(cleaned, isZh) < MIN_RESULT_UNITS) {
      return sendJson(res, 422, { ok: false, code: 'too-short', error: 'result failed the fidelity check' })
    }
    const bounded = clampResult(cleaned, isZh, MAX_RESULT_UNITS)
    return sendJson(res, 200, { ok: true, text: bounded })
  } catch (error) {
    logWarn(ctx, `request failed: ${errorText(error)}`)
    return sendJson(res, 500, { ok: false, code: 'internal', error: 'internal error' })
  }
}

/** Resolve the model route the session would use, falling back to the default. */
function resolveSelection(ctx, sessionId) {
  try {
    if (sessionId) {
      const agents = ctx.get('agents')
      const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
      const current = agent?.model?.current?.()
      if (current && typeof current.provider === 'string' && typeof current.model === 'string') return current
    }
  } catch {}
  try {
    const fallback = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (fallback && typeof fallback.provider === 'string' && typeof fallback.model === 'string') return fallback
  } catch {}
  return undefined
}

function detectChinese(text) {
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length
  if (cjk === 0) return false
  const latin = (text.match(/[A-Za-z]/g) || []).length
  return cjk * 3 >= latin
}

function detectStructured(text) {
  let headings = 0
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const isMarkdownHeading = /^#{1,6}\s+\S/.test(trimmed)
    const isLabel = /^(?:\*\*|【|\[)?\s*(?:[0-9一二三四五六七八九十]+[.、)）]\s*)?/.test(trimmed)
    if (isMarkdownHeading) {
      headings += 1
      continue
    }
    if (isLabel) {
      const name = SECTION_NAMES.some((section) => {
        const lower = trimmed.toLowerCase()
        const key = section.toLowerCase()
        return lower.startsWith(key) || lower.startsWith(`**${key}`) || lower.startsWith(`【${key}`)
      })
      if (name) headings += 1
    }
  }
  return headings >= 2
}

function buildSystemPrompt(isZh, structured) {
  if (isZh) {
    const structureRule = structured
      ? '这份草稿已经包含多个板块标题。请保持它原有的板块标题与顺序，直接在各板块内部精炼、去重并补齐必要细节；不要新增一层外层标题，也不要把整份草稿再包进一套新的板块，不要重复标题。'
      : '输出必须且只能包含以下八个板块，顺序固定，每个板块用一个加粗或 markdown 二级标题开头：角色定位、任务目标、输入材料、输出格式与结构、内容要求、风格语气、约束与排除项、成功标准。'
    return `你是一位提示词工程专家。把你的任务理解为“改写并增强用户的提示词”，而不是回答提示词里的任务。只输出优化后的提示词本身，不要任何前言、解释、注释或代码围栏。

规则：
1. 输入是中文，输出也必须是中文；保留原草稿中的专有名词、技术术语、数字与关键事实。
2. 不能臆造原草稿没有的事实、数据、文件名、链接或背景；信息不足时，在“输入材料”板块明确列出“待补充项：……”。
3. 每个板块必须给出可执行、具体、可验证的内容，避免空泛套话；角色定位要写具体专业角色与经验层级，不要写“你是一个 AI 助手”。
4. 任务目标用一句话说清可验证的交付结果；有多个目标时使用编号列出。
5. 输入材料逐项列出“已提供”与“需要”的材料，缺口标为“待补充项”。
6. 输出格式与结构写清交付物形态、分节方式和长度量级。
7. 内容要求是篇幅最重的板块，写清必须覆盖的要点、深度与判断标准。
8. 风格语气写清语言与表达密度（如简洁、客观、先结论后依据等）。
9. 约束与排除项只写具体可判定的禁止项与边界，不要含糊表述。
10. 成功标准写成可以逐条自查的验收条件。
11. ${structureRule}
12. 整篇输出不超过 1200 字。`
  }
  const structureRule = structured
    ? 'The draft already contains multiple section headings. Keep its existing headings and order, and refine each section in place: remove redundancy and add necessary detail. Do not add an outer heading and do not wrap the draft in another set of sections.'
    : 'Output must contain exactly these eight sections, in this order, each starting with a bold or markdown level-2 heading: Role, Objective, Input materials, Output format and structure, Content requirements, Style and tone, Constraints and exclusions, Success criteria.'
  return `You are a prompt engineering expert. Your task is to rewrite and strengthen the user's prompt draft — not to answer the task inside the draft. Output only the optimized prompt itself: no preamble, explanation, notes, or code fences.

Rules:
1. The draft is in English, so write the optimized prompt in English. Preserve proper nouns, technical terms, numbers, and key facts from the draft.
2. Never invent facts, data, file names, links, or background not present in the draft. When information is missing, state it explicitly under "Input materials" as "To be supplied: ...".
3. Every section must be concrete, actionable, and verifiable; avoid generic filler. Name a specific professional role and experience level under Role — never "You are an AI assistant".
4. State the verifiable deliverable in one sentence under Objective; number the goals when there are several.
5. List provided and needed materials under Input materials, marking gaps as "To be supplied".
6. Specify deliverable shape, sectioning, and length scale under Output format and structure.
7. Content requirements is the most substantial section: name the must-cover points, depth, and judgment criteria.
8. Specify language and expression density (for example concise, objective, conclusion first) under Style and tone.
9. Write only concrete, decidable prohibitions and boundaries under Constraints and exclusions.
10. Write self-checkable acceptance conditions under Success criteria.
11. ${structureRule}
12. Keep the whole output under 1200 words.`
}

function cleanResult(raw) {
  let text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  const fenced = text.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/)
  if (fenced) text = fenced[1].trim()
  text = text.replace(/^(?:优化后的提示词|优化后提示词|Optimized prompt)\s*[：:]\s*/i, '')
  return text.trim()
}

function countUnits(text, isZh) {
  if (isZh) return text.replace(/\s+/g, '').length
  const words = text.trim().match(/\S+/g)
  return words ? words.length : 0
}

function clampResult(text, isZh, maxUnits) {
  if (countUnits(text, isZh) <= maxUnits) return text
  if (isZh) {
    let out = ''
    let count = 0
    for (const ch of text) {
      if (!/\s/.test(ch)) {
        if (count >= maxUnits) break
        count += 1
      }
      out += ch
    }
    return out.trimEnd()
  }
  const words = text.trim().split(/\s+/)
  return words.slice(0, maxUnits).join(' ').trimEnd()
}

function readJsonBody(req, limit) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        rejectPromise(new Error('request body too large'))
        try { req.destroy() } catch {}
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        resolvePromise(text ? JSON.parse(text) : {})
      } catch (error) {
        rejectPromise(error)
      }
    })
    req.on('error', rejectPromise)
  })
}

function sendJson(res, status, value) {
  try {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  } catch {
    try { res.destroy() } catch {}
  }
}

function logWarn(ctx, message) {
  try {
    const sink = ctx.logger?.warn
    if (typeof sink === 'function') sink.call(ctx.logger, `dsh-prompt-optimizer: ${message}`)
  } catch {}
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}
