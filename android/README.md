# 并集 Union — Android 客户端

Kotlin + Jetpack Compose（Material 3），minSdk 26 / target 35，包名 `com.union.android`。
工程结构与 bill 一致：多模块 Gradle、Hilt 依赖注入、Room 本地库、Retrofit + OkHttp、
kotlinx.serialization、DataStore 存会话、WorkManager 同步、Glance 小组件。

## 模块

```
app/                 外壳：MainActivity、底部导航（今天/我们/工具箱/关系/我）、路由
core/                网络（Retrofit + 鉴权刷新）、DTO、DataStore、Room、设计系统
feature/auth/        登录 / 注册 / 首次 setup、服务器地址设置
feature/timeline/    并集时间轴、条目卡片、条目详情与评论、撰写（图片/胶囊/可见性）
feature/rituals/     我们：今日一问 / 99 件小事 / 纪念日 / 那年今日 / 随机翻页 / 月刊
feature/social/      关系：情侣绑定、屏蔽、搜索用户
feature/me/          我：资料、默认可见性、改密、回收站、服务器地址、退出
feature/play/        工具箱：小应用列表 + WebView 宿主（window.union 桥 + SSE 实时）
```

feature 之间不互相依赖，只依赖 `core`。

## 构建

```bash
export ANDROID_HOME=$HOME/Android/Sdk
cd android
./gradlew :app:assembleDebug        # → app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:assembleRelease      # → app/build/outputs/apk/release/app-release.apk（R8 压缩）
./gradlew :core:testDebugUnitTest :app:testDebugUnitTest   # JVM 单测
```

需 JDK 17（`JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64`，JDK 25 跑不了 Gradle）。

正式签名参数放在仓库之外的 properties 文件（`storeFile`、`storePassword`、`keyAlias`、`keyPassword`），路径按顺序取 `-PunionSigningProps=…`、环境变量 `UNION_SIGNING_PROPS`、默认 `~/Android/union-signing.properties`；文件不存在时 release 不签名，构建照常通过。debug 与 release 签名不同，换装需先卸载。

依赖仓库走阿里云镜像（见 `settings.gradle.kts`），无需代理。

## 首次运行

1. 装 APK，打开后点「服务器」，填 `http://<你的服务器>:3100/api/v1`（模拟器用 `http://10.0.2.2:3100/api/v1`）。
2. 「保存并检测」会请求 `/setup/status`，通过后登录或注册（邀请码注册）。
3. debug 与 release 都允许明文 HTTP（`res/xml/network_security_config.xml`，自部署常没有 HTTPS）；地址以 `http://` 开头时登录页提示「当前为明文 HTTP，内容在传输中不加密」，不拦截。有条件仍建议上 HTTPS。

## 版本号与 App 内更新

- `versionCode` 取 `-PunionVersionCode=…`，没给就用打包时刻的 `yyMMddHH`（单调递增，例如 `26122112`）；`versionName` 取 `-PunionVersionName=…`，默认 `0.1.<versionCode>`。
- 打开 App 与回到前台时（每 6 小时最多一次）请求 `GET /api/v1/app/latest`，`version_code` 比本机大才在「我」页顶部提示，今天页不弹窗。点「更新」用系统下载器下到应用私有目录，校验 sha256 后调起系统安装器；需要允许「安装未知应用」。
- 上传新包：管理员 `POST /api/v1/admin/releases`（`version_code` 必须大于已有最大值），见 `../docs/API.md` §11。

## 服务器地址

- 存在 DataStore（`union.preferences_pb`），改地址即重建 Retrofit 实例（`ApiProvider`）。
- 默认值在打包时注入（`core` 的 `BuildConfig.DEFAULT_BASE_URL`），地址不写进仓库。取值顺序：`-PunionServerUrl=…`、环境变量 `UNION_SERVER_URL`、签名属性文件（同上）里的 `defaultServerUrl`；都没有时回落到 `http://10.0.2.2:3100/api/v1`（模拟器访问宿主机）。
- 用户在登录页或「我 → 高级」手动改过的地址优先于注入值；登录页地址框默认显示注入值。

## 小应用宿主

`MiniappActivity` 用 WebView 打开 `https://miniapp.union.local/<slug>/<entry>`（虚拟域名），
`WebViewClient.shouldInterceptRequest` 把请求交给 OkHttp：改写成真实服务器 `$origin/miniapps/<slug>/...`
（`/sdk/*` 走 `$origin/sdk/*`）并附加 Bearer，页面内的 fetch/XHR 自动带登录态、无跨域问题。
页面里的 `window.union.*` 经 `UnionNative` 接口转到原生（`MiniappActivity.Bridge`），实时通道走 SSE。
宿主同样支持 `alert()`（`WebChromeClient` 弹原生对话框）。详见 `../docs/ARCHITECTURE.md` 的小应用章节。

## 已知说明

- 离线写队列（`PendingQueue`）已实现；change_log 增量流与 `/sync/snapshot` 重对齐客户端尚未接入，当前是「在线拉取 + 本地缓存」。
- 桌面小组件（Glance，1×2 / 2×2 / 4×2）与系统分享直达已实现（M4）。
- App 内更新安装后的自启动未在真机验证（见 `../docs/TODO.md`）。
