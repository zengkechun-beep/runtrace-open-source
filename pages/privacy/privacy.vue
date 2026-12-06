<template>
  <view class="page">
    <scroll-view scroll-y class="scroll">
      <view class="sheet">
        <text class="title">跑迹 RunTrace 隐私政策</text>
        <text class="meta">更新日期：2026-12-06｜适用于 Android 版 1.x</text>

        <text class="lead">
          跑迹没有账号体系，你的成绩、奖牌、相册只保存在手机里。原生运行时会处理必要的设备、应用与故障信息，详见下面的第三方说明。
          这份说明写清楚：哪些数据在本地、哪些会联网、要哪些权限、怎么删。
        </text>

        <text class="h">一、只存在手机里的数据</text>
        <text class="p">以下数据保存在 App 私有目录的本地数据库（SQLite）和应用文件目录，不会上传到任何服务器：</text>
        <text class="li">• 个人资料：昵称、城市、跑龄等你自己填的内容</text>
        <text class="li">• 赛事相关：收藏、报名计划、备注</text>
        <text class="li">• 完赛记录：成绩、名次、照片路径、删除记录</text>
        <text class="li">• 奖牌、证书、赛事相册的照片与元数据</text>
        <text class="li">• 设置项：默认城市、后台地址、快照地址</text>
        <text class="p">卸载 App 或用「设置 → 清空全部数据」会删除以上内容。建议先用「完整备份」导出到手机或电脑。</text>

        <text class="h">二、联网与外部应用</text>
        <text class="p">1. 首次安装随包带有一份公共赛事资料，不联网也能初始化本地目录。它只包含公开赛事与周边信息，不包含其他用户的个人资料。</text>
        <text class="p">2. 点击「更新公共赛事资料」时，默认从内置的公共只读快照地址下载赛事 JSON，无需配置后台。如果你主动配置自定义赛事服务，则先从该服务同步，不可达时再尝试快照。两者均不带你的个人成绩、照片或账号；服务提供方会收到常规 IP 与请求头日志。</text>
        <text class="p">两种请求都由你点「同步」触发，App 不会在后台自动上传任何东西。</text>
        <text class="p">3. 主动点击赛事或周边的来源链接时，由浏览器或相应应用打开网页，该服务会按自己的规则处理访问请求。</text>
        <text class="p">4. 点击「打开地图」后，你可以选择网页版、高德或百度地图。跑迹将所选公共地点名称、地址及赛事城市交给外部地图或浏览器搜索，不传递你的成绩、照片或当前位置。客户端无法启动时会尝试网页版。后续定位、路线和导航由相应服务按它的授权和隐私政策处理。</text>
        <text class="p">5. 点击「复制地址」时，只将所选地点文字写入系统剪贴板。无法打开地图时会先询问是否复制，不会自动改写剪贴板。</text>
        <text class="p">6. 「支持开发者」展示随 App 打包的收款码，不接入支付 SDK，也不读取或上传付款结果。只有你点击保存时才向相册写入这张图片；后续付款由你在微信中自行操作，并适用微信的隐私规则。复制 GitHub 项目地址只会将该公开网址写入剪贴板。</text>

        <text class="h">三、权限用途</text>
        <text class="li">• 网络：同步赛事资料、下载快照</text>
        <text class="li">• 相机：拍摄或扫描完赛证书、奖牌；照片只存在本机</text>
        <text class="li">• 相册：选择赛事照片、保存照片副本；只读写你选中的文件</text>
        <text class="li">• 定位：只有你主动点「定位」时读一次，用来把首页城市切到最近的广东城市；位置不保存、不上传</text>
        <text class="p">拒绝任一权限只会影响对应功能，不影响浏览赛事。</text>

        <text class="h">四、第三方</text>
        <text class="p">本版本不接入广告、独立运营统计、云推送或第三方崩溃上报 SDK。公共赛事快照托管在阿里云 OSS（公共读），只提供静态文件下载。</text>
        <text class="p">App 包含 DCloud uni-app 原生引擎（提供方：数字天堂〔北京〕网络技术有限公司），用于运行应用。根据其官方政策，引擎为排查性能与故障，会处理设备品牌型号、CPU 与屏幕参数、系统版本、网络类型、IP、User Agent、语言时区、模拟器或 root 状态、随机生成的匿名设备标识，以及应用名称、包名、版本、AppId、包含的 SDK、异常堆栈、启动时间和内存消耗。该匿名标识不包含 OAID、IDFA、IMEI 或 Android ID。此处引擎数据与仅保存在本机的成绩、照片不同。</text>
        <text class="p" selectable>DCloud App 引擎隐私政策：https://dcloud.io/license/appprivacy.html。首次启动通过原生提示提供政策入口，由你选择是否同意；拒绝会退出应用，定位、相机或相册等系统权限仍在相应操作时单独处理。</text>
        <text class="p">本版本不内嵌地图 SDK，也不调用地图路线查询接口；地图由你主动打开的外部应用提供。未来若加入广告或推广服务，将按实际数据处理方式更新说明。</text>

        <text class="h">五、你的控制权</text>
        <text class="li">• 查看与修改：所有资料都在 App 内可直接改</text>
        <text class="li">• 删除单条：成绩支持删除并在「已删除成绩」里恢复或彻底清空</text>
        <text class="li">• 整体清空：设置 → 清空全部数据（不可恢复，先备份）</text>
        <text class="li">• 外部访问：是否同步、打开来源或打开地图由你主动选择；App 无后台网络任务</text>

        <text class="h">六、数据安全</text>
        <text class="p">数据在 App 私有目录内，其他应用无法直接读取；备份文件由你自行保管，导出后请勿随意分享。</text>

        <text class="h">七、变更与联系</text>
        <text class="p">政策有实质变化时会在 App 内提示并更新本页。问题与建议：在「我的 → 关于与设置 → 支持开发者」复制 GitHub 项目地址，通过 Issues 提交反馈。公开反馈请勿包含私人照片、个人备份或付款记录。</text>

        <view class="footer"></view>
      </view>
    </scroll-view>
  </view>
</template>

<script>
export default {
  data() {
    return {}
  }
}
</script>

<style>
.page {
  min-height: 100vh;
  background: #F6F4ED;
}
.scroll {
  height: 100vh;
}
.sheet {
  padding: 40rpx 36rpx 64rpx;
}
.title {
  display: block;
  font-size: 38rpx;
  font-weight: 600;
  color: #1f2a30;
}
.meta {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #7C8B83;
}
.lead {
  display: block;
  margin-top: 28rpx;
  padding: 24rpx;
  background: #ffffff;
  border-radius: 16rpx;
  font-size: 26rpx;
  line-height: 1.7;
  color: #3c4a52;
}
.h {
  display: block;
  margin-top: 40rpx;
  font-size: 30rpx;
  font-weight: 600;
  color: #1f2a30;
}
.p {
  display: block;
  margin-top: 14rpx;
  font-size: 26rpx;
  line-height: 1.75;
  color: #3c4a52;
}
.li {
  display: block;
  margin-top: 10rpx;
  font-size: 26rpx;
  line-height: 1.7;
  color: #3c4a52;
}
.footer {
  height: 40rpx;
}
</style>
