import { StoreExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalStoreExtensions } from "@blocksuite/affine/extensions/store";

// DocImpl 只依赖此配置链。未接入 AFFiNE 的应用级服务和远程 feature flag。
const value = new StoreExtensionManager(getInternalStoreExtensions());
const config = { init: () => config, featureFlag: () => config, value };
export const getStoreManager = () => ({ config, value });
