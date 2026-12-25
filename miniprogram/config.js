/**
 * 番历集中配置入口。
 *
 * - cloudEnvId：微信云开发环境 ID。留空时使用开发者工具的默认云环境；正式使用请填明确的值。
 * - brand：品牌文案与占位图标路径。
 * - subscribeTemplate：一次性订阅消息模板 ID 与字段映射占位。
 *   模板尚未选定，后续推送票会按实际模板关键词适配；这里只保存公开配置。
 *
 * 不要把 AppSecret、私钥或其它私有配置写进这个文件或仓库。
 */
module.exports = {
  cloudEnvId: 'fanli-d5ggmwg1qc25e66d1',
  brand: {
    name: '番历',
    latinName: 'Fanli',
    slogan: '今天播什么，一眼就知道。',
    icon: '/assets/brand/icon.png'
  },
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
