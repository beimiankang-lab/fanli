/**
 * 云端订阅消息模板配置的单一来源。
 *
 * 修改后把本文件同步到两个云函数里：
 *   cloudfunctions/api/shared/template-config.js
 *   cloudfunctions/pushReminders/shared/template-config.js
 * 并让 miniprogram/config.js 的 subscribeTemplate 保持相同的 id / title / fields 映射。
 *
 * 模板尚未选定，先使用占位文案与空模板 ID；只保存可公开的模板 ID、标题与关键词映射，
 * 不要把 AppSecret、私钥或其它私有配置写进这里或仓库。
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
