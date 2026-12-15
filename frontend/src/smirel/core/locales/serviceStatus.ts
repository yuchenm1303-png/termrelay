export default {
  zh: {
    title: '服务状态',
    lead: '各上游渠道最近的检测结果，每分钟自动刷新。点击某一项可查看各模型的可用率。',
    status: {
      operational: '正常',
      degraded: '较慢',
      failed: '失败',
      error: '异常',
      unknown: '未检测',
    },
    overall: {
      operational: '所有服务运行正常',
      degraded: '部分服务响应较慢',
      failed: '部分服务暂时不可用',
    },
    updatedAt: '更新于 {time}',
    availability: '7 天可用率 {value}',
    timeline: '最近检测记录',
    columns: {
      model: '模型',
      status: '状态',
      latency: '最近延迟',
      avgLatency: '7 天平均延迟',
    },
    empty: '暂无可显示的服务状态。',
  },
  en: {
    title: 'Service status',
    lead: 'Latest checks of each upstream channel, refreshed every minute. Select an entry for per-model uptime.',
    status: {
      operational: 'Operational',
      degraded: 'Slow',
      failed: 'Failed',
      error: 'Error',
      unknown: 'Not checked',
    },
    overall: {
      operational: 'All services operational',
      degraded: 'Some services are slow',
      failed: 'Some services are unavailable',
    },
    updatedAt: 'Updated {time}',
    availability: '7-day uptime {value}',
    timeline: 'Recent checks',
    columns: {
      model: 'Model',
      status: 'Status',
      latency: 'Latest latency',
      avgLatency: '7-day avg latency',
    },
    empty: 'No service status to show yet.',
  },
}
