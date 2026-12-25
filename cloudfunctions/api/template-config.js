/**
 * 云端订阅消息模板配置（与 miniprogram/config.js 的 subscribeTemplate 保持一致）。
 *
 * 模板尚未选定，先使用占位文案与空模板 ID。选定后：
 *   1. 在 miniprogram/config.js 填 subscribeTemplate.id / title / fields；
 *   2. 把同样的 subscribeTemplate 填到这里（后续 pushReminders 也使用同一份字段映射）。
 * 这里的配置会在云函数部署时随 api 一起上传；只保存公开的模板 ID 与字段占位，敏感信息不要写入。
 */
module.exports = {
  subscribeTemplate: {
    id: '',
    title: '',
    fields: {
      name: '',
      episode: '',
      time: ''
    }
  }
};
