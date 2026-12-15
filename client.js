/* global window, document, fetch */
/**
 * dsh-prompt-optimizer — client half.
 *
 * A sparkle button in `conversation.input.right`, left of the model selector
 * and send button. It reads the composer draft, asks the host route to rewrite
 * it through the already configured model route, and writes the result back
 * through InputActions.setDraft.
 */
window.__ModuleLoader__.load({
  id: 'dsh-prompt-optimizer',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    let ReactDOM
    try {
      ReactDOM = require('react-dom')
    } catch {
      ReactDOM = undefined
    }
    const h = React.createElement

    const NS = 'dsh-prompt-optimizer'
    const API = '/dsh-prompt-optimizer'
    const SLOT = 'conversation.input.right'
    const MAX_DRAFT_CHARS = 8000
    const CLIENT_TIMEOUT_MS = 65_000
    const STYLE_ID = 'dsh-prompt-optimizer/trigger.css'

    const zh = {
      button: '优化提示词',
      aria: '✨ 优化提示词',
      loading: '正在优化提示词…',
      empty: '请先输入你的意图',
      tooLong: '草稿超过 8000 字，无法优化',
      timeout: '优化超时，已保留原草稿',
      tooShort: '优化结果不够完整，已保留原草稿',
      modelFailed: '优化失败，已保留原草稿',
      truncated: '优化结果被截断，已保留原草稿',
      emptyResult: '优化结果为空，已保留原草稿',
      noModel: '当前没有可用的模型路由',
      generic: '优化失败，已保留原草稿',
      success: '已优化并回填',
    }

    const en = {
      button: 'Optimize prompt',
      aria: '✨ Optimize prompt',
      loading: 'Optimizing prompt…',
      empty: 'Type your intent first',
      tooLong: 'The draft exceeds 8000 characters and cannot be optimized',
      timeout: 'Optimization timed out; the original draft was kept',
      tooShort: 'The result was too short; the original draft was kept',
      modelFailed: 'Optimization failed; the original draft was kept',
      truncated: 'The result was truncated; the original draft was kept',
      emptyResult: 'The result was empty; the original draft was kept',
      noModel: 'No model route is available',
      generic: 'Optimization failed; the original draft was kept',
      success: 'Optimized and filled back',
    }

    const CSS = [
      '.po-root{display:inline-flex;align-items:center;min-width:0;flex:none;position:relative}',
      '.po-trigger{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;',
      'width:28px;height:28px;padding:0;margin:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;',
      'color:var(--dsw-alias-label-tertiary,#8b8b8b);font:inherit;line-height:1;cursor:pointer;',
      'transition:background-color .12s ease,color .12s ease}',
      '.po-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));',
      'color:var(--dsw-alias-label-secondary,#5c5c5c)}',
      '.po-trigger[data-busy="true"]{opacity:.75;cursor:progress}',
      '.po-trigger:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}',
      '.po-trigger svg{display:block;flex:none}',
      '.po-spin{animation:po-spin .9s linear infinite;transform-origin:50% 50%}',
      '@keyframes po-spin{to{transform:rotate(360deg)}}',
      '.po-toast{position:fixed;z-index:2147483000;transform:translate(-50%,-100%);',
      'max-width:min(320px,calc(100vw - 24px));padding:6px 10px;box-sizing:border-box;',
      'border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));',
      'border-radius:var(--dsw-radius-md,10px);',
      'background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1,#2b2b2b));',
      'color:var(--dsw-alias-label-primary,#f5f5f5);font-size:12px;line-height:1.45;',
      'white-space:normal;overflow-wrap:anywhere;pointer-events:none;',
      'box-shadow:0 6px 24px rgba(0,0,0,.28)}',
      '.po-toast[data-kind="error"]{color:var(--dsw-alias-state-error-primary,#ff7a7a)}',
    ].join('')

    const selectDraft = (state) => (state && typeof state.draft === 'string' ? state.draft : '')

    const ERROR_KEYS = {
      empty: 'empty',
      'too-long': 'tooLong',
      timeout: 'timeout',
      'too-short': 'tooShort',
      'model-failed': 'modelFailed',
      truncated: 'truncated',
      'empty-result': 'emptyResult',
      'no-model': 'noModel',
    }

    function sparkleIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M7.1 1.4l1.35 3.55 3.55 1.35-3.55 1.35L7.1 11.2 5.75 7.65 2.2 6.3l3.55-1.35L7.1 1.4z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M12.2 9.4l.62 1.63 1.63.62-1.63.62-.62 1.63-.62-1.63-1.63-.62 1.63-.62.62-1.63z',
          fill: 'currentColor',
        }),
      )
    }

    function spinnerIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': 'true', focusable: 'false', className: 'po-spin' },
        h('circle', {
          cx: 8, cy: 8, r: 5.4,
          fill: 'none',
          stroke: 'currentColor',
          strokeOpacity: 0.25,
          strokeWidth: 1.6,
        }),
        h('path', {
          d: 'M8 2.6a5.4 5.4 0 0 1 5.4 5.4',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
        }),
      )
    }

    function OptimizeButton(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const useInput = props.useInput
      const draft = typeof useInput === 'function' ? useInput(selectDraft) : ''
      const sessionId =
        typeof props.sessionId === 'string' && props.sessionId !== ''
          ? props.sessionId
          : typeof props.chatId === 'string' && props.chatId !== ''
            ? props.chatId
            : undefined

      const [busy, setBusy] = React.useState(false)
      const [toast, setToast] = React.useState(null)
      const busyRef = React.useRef(false)
      const mountedRef = React.useRef(true)
      const timerRef = React.useRef(null)
      const abortRef = React.useRef(null)
      const btnRef = React.useRef(null)

      React.useEffect(() => () => {
        mountedRef.current = false
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        if (abortRef.current !== null) abortRef.current.abort()
      }, [])

      const showToast = (text, kind) => {
        if (!mountedRef.current) return
        let left = 120
        let top = 120
        try {
          const rect = btnRef.current?.getBoundingClientRect?.()
          if (rect && typeof window !== 'undefined') {
            const center = rect.left + rect.width / 2
            const margin = Math.min(150, (window.innerWidth || 320) / 2)
            left = Math.min(Math.max(center, margin), (window.innerWidth || 320) - margin)
            top = Math.max(rect.top - 8, 8)
          }
        } catch {}
        setToast({ text, kind, left, top, id: Date.now() + Math.random() })
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          if (mountedRef.current) setToast(null)
        }, 2600)
      }

      const errorMessage = (code) => t(ERROR_KEYS[code] || 'generic')

      const handleClick = async () => {
        if (busyRef.current) return
        const current = typeof draft === 'string' ? draft : ''
        if (!current.trim()) {
          showToast(t('empty'), 'info')
          return
        }
        if (current.length > MAX_DRAFT_CHARS) {
          showToast(t('tooLong'), 'error')
          return
        }
        const inputActions = props.inputActions
        if (!inputActions || typeof inputActions.setDraft !== 'function') {
          showToast(t('generic'), 'error')
          return
        }
        busyRef.current = true
        setBusy(true)
        const controller = new AbortController()
        abortRef.current = controller
        const timeoutId = setTimeout(() => {
          try { controller.abort() } catch {}
        }, CLIENT_TIMEOUT_MS)
        try {
          const response = await fetch(API + '/optimize', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ draft: current, sessionId }),
            signal: controller.signal,
          })
          if (!mountedRef.current) return
          let data
          try { data = await response.json() } catch {}
          if (!response.ok || !data || data.ok !== true || typeof data.text !== 'string' || !data.text.trim()) {
            const code = data && typeof data.code === 'string' ? data.code : 'generic'
            showToast(errorMessage(code), 'error')
            return
          }
          try {
            inputActions.setDraft(data.text)
          } catch {
            showToast(t('generic'), 'error')
            return
          }
          showToast(t('success'), 'info')
        } catch {
          if (!mountedRef.current) return
          if (controller.signal.aborted) showToast(t('timeout'), 'error')
          else showToast(t('generic'), 'error')
        } finally {
          clearTimeout(timeoutId)
          if (abortRef.current === controller) abortRef.current = null
          busyRef.current = false
          if (mountedRef.current) setBusy(false)
        }
      }

      const toastNode = toast
        ? h('div', {
            key: toast.id,
            className: 'po-toast',
            role: 'status',
            'aria-live': 'polite',
            'data-kind': toast.kind,
            style: { left: toast.left, top: toast.top },
          }, toast.text)
        : null

      const portalToast =
        toastNode !== null && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
          ? ReactDOM.createPortal(toastNode, document.body)
          : toastNode

      return h(
        React.Fragment,
        null,
        h(
          'span',
          { className: 'po-root' },
          h(
            'button',
            {
              ref: btnRef,
              type: 'button',
              className: 'po-trigger',
              'data-busy': busy ? 'true' : 'false',
              'aria-label': t('aria'),
              'aria-busy': busy,
              disabled: busy,
              title: busy ? t('loading') : t('button'),
              onClick: handleClick,
            },
            busy ? spinnerIcon() : sparkleIcon(),
          ),
        ),
        portalToast,
      )
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, 'zh-CN': zh, en }), 'dsh-prompt-optimizer: dictionaries')

      ctx.effect(() => {
        if (typeof document === 'undefined') return
        const selector = `style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`
        if (document.querySelector(selector) !== null) return
        const tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-prompt-optimizer'
        tag.dataset.pluginCss = STYLE_ID
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => tag.remove()
      }, 'dsh-prompt-optimizer: trigger styles')

      try {
        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: 'dsh-prompt-optimizer',
          order: 97,
          locale: NS,
          inject: (sessionId) => ({ chatId: typeof sessionId === 'string' ? sessionId : undefined }),
        }, OptimizeButton))
      } catch (error) {
        try { ctx.logger?.warn?.('dsh-prompt-optimizer: composer button not registered: %s', String(error)) } catch {}
      }
    }

    exports.inject = ['slots', 'locale']
    exports.apply = apply
    return module.exports
  },
})
