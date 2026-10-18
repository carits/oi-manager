# 离线 Ops 制品构建

此入口独立于 GitHub CI。它只从当前干净分支的 HEAD 构建，生成 `OfflineReleaseManifest`、完整 `delivery.zip`、`build-inputs.json` 和只读 `candidate.json`；不会签名、安装或发布。生产资格仍由 Ops 单独核验和批准。

在隔离的 Linux x64/glibc、Node 24.21.0、pnpm 10.33.0 构建环境中，先用冻结锁安装依赖并构建与现有 `ops-release.yml` 相同的四个运行组件，再设置生产构建输入（`APP_ENV=production`、`CSP_MODE=enforce`、`NEXT_PUBLIC_API_URL=` 等），然后执行：

```sh
node scripts/package-ops-offline-release.mjs
```

输出在 `.ops-offline-release/`。交付 `delivery.zip`、无换行的 `build-inputs.json` 和只读 `candidate.json`，不生成 `proof.json`，也不读取任何签名私钥。脚本核对仓库、分支头、提交、运行组件内容摘要与身份文件，并限制完整 ZIP 不超过 256 MiB。若超过上限，报告实际字节数，不能截包或降低检查门槛。Ops 的受限签署 Helper 应重验准确字节及源码后签发；候选文件本身不授予生产发布资格。
