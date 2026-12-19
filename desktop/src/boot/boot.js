'use strict'

/**
 * The boot window's behaviour.
 *
 * The page has two views — waiting and failed — and the shell decides which one
 * is showing. It also owns the two strings a person actually needs: the phase
 * the wait is in, and, when it fails, why and where the logs are.
 *
 * Text is bilingual and chosen by the system locale rather than by a setting,
 * because this page runs before the app's preferences have been read.
 */

const STRINGS = {
  en: {
    kicker: 'Screening room',
    starting: 'Starting the server…',
    probing: 'Looking for a running server…',
    connecting: 'Connecting to the server…',
    failedTitle: 'LocalReel could not start',
    retry: 'Try again',
    openLogs: 'Open log folder',
    quit: 'Quit',
    details: 'Details',
  },
  zh: {
    kicker: '放映室',
    starting: '正在启动服务…',
    probing: '正在查找已运行的服务…',
    connecting: '正在连接服务…',
    failedTitle: 'LocalReel 无法启动',
    retry: '重试',
    openLogs: '打开日志目录',
    quit: '退出',
    details: '详细信息',
  },
}

const locale = String(navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en'
const text = STRINGS[locale]
const t = key => text[key] ?? STRINGS.en[key] ?? key

const statusLine = document.getElementById('status-line')
const failedView = document.querySelector('[data-view="failed"]')
const bootingView = document.querySelector('[data-view="booting"]')
const failureBody = document.getElementById('failure-body')
const diagnostics = document.getElementById('diagnostics')
const diagnosticsBody = document.getElementById('diagnostics-body')

for (const node of document.querySelectorAll('[data-i18n]')) {
  node.textContent = t(node.dataset.i18n)
}

const api = window.localreel

if (api) {
  api.onStatus(payload => {
    document.documentElement.dataset.state = 'booting'
    bootingView.hidden = false
    failedView.hidden = true
    const phase = payload?.phase
    if (phase === 'probing') statusLine.textContent = t('probing')
    else if (phase === 'connecting') statusLine.textContent = t('connecting')
    else if (phase === 'starting') statusLine.textContent = t('starting')
  })

  api.onFailure(payload => {
    if (!payload) return
    document.documentElement.dataset.state = 'failed'
    bootingView.hidden = true
    failedView.hidden = false
    failureBody.textContent = payload.message ?? ''
    diagnostics.hidden = !payload.detail
    if (payload.detail) {
      diagnosticsBody.textContent = payload.detail
    }
  })

  api.onTheme(colors => {
    if (!colors) return
    const root = document.documentElement.style
    if (colors.background) root.setProperty('--bg', colors.background)
    if (colors.foreground) root.setProperty('--fg', colors.foreground)
    if (colors.accent) root.setProperty('--accent', colors.accent)
  })
}

document.addEventListener('click', event => {
  const action = event.target?.closest?.('[data-action]')?.dataset?.action
  if (!action || !api) return
  if (action === 'retry') api.retry()
  else if (action === 'logs') api.openLogs()
  else if (action === 'quit') api.quit()
})
