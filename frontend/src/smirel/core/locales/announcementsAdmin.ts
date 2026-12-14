export default {
  zh: {
    status: {
      draft: '草稿',
      active: '已发布',
      archived: '已归档',
    },
    notify: {
      silent: '静默',
      popup: '弹窗提醒',
    },
    window: {
      always: '长期',
      now: '立即',
      never: '不结束',
    },
    editor: {
      edit: '编辑公告',
      create: '新建公告',
    },
    errors: {
      required: '标题和内容不能为空',
      window: '结束时间必须晚于开始时间',
    },
    notice: {
      saved: '已保存「{title}」',
      created: '已创建「{title}」',
      active: '「{title}」已发布',
      archived: '「{title}」已归档',
      draft: '「{title}」已设为草稿',
      updated: '「{title}」已更新',
      confirmDelete: '确定删除公告「{title}」？此操作不可撤销。',
      deleted: '已删除「{title}」',
    },
    title: '公告',
    lead: '发布给用户的系统公告。只有「已发布」且在展示时间内的公告会出现在用户的公告页；「弹窗提醒」会在用户登录后主动提示。',
    filters: {
      search: '搜索',
      searchPlaceholder: '标题或内容',
      status: '状态',
    },
    columns: {
      title: '标题',
      notify: '提醒方式',
      window: '展示时间',
      updated: '更新于',
      actions: '操作',
    },
    audience: {
      targeted: '定向用户',
      all: '所有用户',
    },
    outOfWindow: '不在展示时间内',
    actions: {
      publish: '发布',
      archive: '归档',
    },
    empty: '还没有公告',
    form: {
      content: '内容',
      start: '开始展示',
      startHint: '留空表示立即',
      end: '结束展示',
      endHint: '留空表示不结束',
      targeting: '这条公告设置了定向条件，保存时保持不变。',
    },
  },
  en: {
    status: {
      draft: 'Draft',
      active: 'Published',
      archived: 'Archived',
    },
    notify: {
      silent: 'Silent',
      popup: 'Pop-up',
    },
    window: {
      always: 'Always',
      now: 'Now',
      never: 'No end',
    },
    editor: {
      edit: 'Edit announcement',
      create: 'New announcement',
    },
    errors: {
      required: 'Title and content are required',
      window: 'The end time must be after the start time',
    },
    notice: {
      saved: 'Saved “{title}”',
      created: 'Created “{title}”',
      active: '“{title}” published',
      archived: '“{title}” archived',
      draft: '“{title}” moved to draft',
      updated: '“{title}” updated',
      confirmDelete: 'Delete the announcement “{title}”? This can’t be undone.',
      deleted: 'Deleted “{title}”',
    },
    title: 'Announcements',
    lead: 'System announcements for users. Only published announcements within their display window appear on the user page; pop-up ones are shown after users sign in.',
    filters: {
      search: 'Search',
      searchPlaceholder: 'Title or content',
      status: 'Status',
    },
    columns: {
      title: 'Title',
      notify: 'Notification',
      window: 'Display window',
      updated: 'Updated',
      actions: 'Actions',
    },
    audience: {
      targeted: 'Targeted users',
      all: 'All users',
    },
    outOfWindow: 'Outside display window',
    actions: {
      publish: 'Publish',
      archive: 'Archive',
    },
    empty: 'No announcements yet',
    form: {
      content: 'Content',
      start: 'Show from',
      startHint: 'Leave empty to start now',
      end: 'Show until',
      endHint: 'Leave empty for no end',
      targeting: 'This announcement has targeting rules; they’re kept when you save.',
    },
  },
}
