export default {
  zh: {
    auth: {
      jwt: '登录会话',
      adminKey: '管理员 API Key',
    },
    title: '审计日志',
    lead: '管理后台的写操作与登录、二次验证等安全事件。记录只读，请求体已脱敏；清理需要 TOTP 验证，且始终保留最近 30 天。',
    filters: {
      search: '搜索',
      searchPlaceholder: '路径、动作或操作者邮箱',
      method: '请求方法',
      authMethod: '认证方式',
    },
    columns: {
      actor: '操作者',
      action: '动作',
      request: '请求',
      ip: '来源 IP',
    },
    empty: '没有符合条件的审计记录',
    detail: {
      extra: '附加信息',
      body: '请求体（已脱敏）',
      noBody: '无请求体',
    },
  },
  en: {
    auth: {
      jwt: 'Session',
      adminKey: 'Admin API key',
    },
    title: 'Audit log',
    lead: 'Admin write operations and security events such as sign-ins and step-up verification. Records are read-only and request bodies are redacted; clearing requires TOTP and always keeps the last 30 days.',
    filters: {
      search: 'Search',
      searchPlaceholder: 'Path, action or actor email',
      method: 'Method',
      authMethod: 'Auth method',
    },
    columns: {
      actor: 'Actor',
      action: 'Action',
      request: 'Request',
      ip: 'Source IP',
    },
    empty: 'No matching audit records',
    detail: {
      extra: 'Additional details',
      body: 'Request body (redacted)',
      noBody: 'No request body',
    },
  },
}
