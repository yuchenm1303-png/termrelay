export default {
  zh: {
    starter: {
      prompt: '一只漫步在未来城市的橘猫，电影质感，柔和光影',
      title: '我的第一张创作画布',
    },
    data: {
      invalid: '画布数据无效，未写入本地储存',
      full: '本地画布容量已满，请导出备份或减少项目',
      tooLarge: '文件太大，无法安全导入',
      notJson: '不是有效的画布 JSON 文件',
      unsupported: '文件格式不受支持或数据不完整',
      importSuffix: ' · 导入',
    },
    assets: {
      unsupportedBrowser: '当前浏览器不支持本地素材存储',
      noAccess: '无法访问浏览器素材存储',
      badOwner: '素材归属信息无效',
      types: '仅支持 PNG、JPEG、WebP、GIF、MP4 或 WebM',
      size: '图片不能超过 12MB，视频不能超过 32MB',
      saveFailed: '素材保存失败，请检查浏览器存储空间',
      saveCancelled: '素材保存被取消',
      readFailed: '素材读取失败',
    },
    cloud: {
      quoteUnverified: '报价未通过核验，请勿执行生成任务',
    },
  },
  en: {
    starter: {
      prompt: 'An orange cat strolling through a future city, cinematic, soft light',
      title: 'My first canvas',
    },
    data: {
      invalid: 'Canvas data is invalid and was not saved locally',
      full: 'Local canvas storage is full. Export a backup or remove projects.',
      tooLarge: 'The file is too large to import safely',
      notJson: 'Not a valid canvas JSON file',
      unsupported: 'Unsupported file format or incomplete data',
      importSuffix: ' · imported',
    },
    assets: {
      unsupportedBrowser: 'This browser doesn’t support local media storage',
      noAccess: 'Couldn’t access browser media storage',
      badOwner: 'Invalid media ownership data',
      types: 'Only PNG, JPEG, WebP, GIF, MP4 or WebM are supported',
      size: 'Images can be up to 12 MB and videos up to 32 MB',
      saveFailed: 'Couldn’t save media. Check your browser storage.',
      saveCancelled: 'Media save was cancelled',
      readFailed: 'Couldn’t read media',
    },
    cloud: {
      quoteUnverified: 'The quote failed verification; don’t run the generation',
    },
  },
}
