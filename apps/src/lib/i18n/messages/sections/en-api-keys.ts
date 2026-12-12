import type { MessageCatalog } from "../types";

export const EN_API_KEYS_MESSAGES: MessageCatalog = {
  "Gateway access": "Gateway access",
  项目: "Project",
  "Token / 金额": "Token / Amount",
  已花费: "Spent",
  不限额: "Unlimited",
  已达上限: "Limit reached",
  管理员视图: "Admin view",
  成员视图: "Member view",
  "请选择平台 Key 归属成员": "Select the member owner for this platform key",
  账号组筛选: "Account group filter",
  账号计划筛选: "Account plan filter",
  账号分组筛选: "Custom account group filter",
  全部分组: "All groups",
  "仅在选中的自定义账号分组内轮转；与账号计划筛选同时设置时，账号必须同时满足两项条件。":
    "Rotate only within the selected custom account group. When a plan filter is also set, accounts must match both filters.",
  "尚未配置账号分组。请先在 OpenAI 账号池中编辑账号并填写分组。":
    "No account groups are configured. Edit an account in the OpenAI account pool and assign a group first.",
  "额度分发开启时，平台 Key 必须归属到一个成员钱包。":
    "When quota distribution is enabled, the platform key must belong to a member wallet.",
  "未开启额度分发时可先不分配，开启后再补齐归属。":
    "When quota distribution is not enabled, you may leave this unassigned and fill in ownership later.",
  "总额度限制 (Token，可选)": "Total quota limit (tokens, optional)",
  不填表示不限制: "Leave blank for no limit",
  K: "K",
  M: "M",
  "达到上限后，这把平台密钥的新请求会被拒绝；已在途请求会按完成后的真实用量继续统计。":
    "After the limit is reached, new requests using this platform key will be rejected. In-flight requests continue to be counted by their final actual usage.",
  按: "By",
  参考估算: "Reference estimate",
  "配置网关访问凭据，可按需设置模型、推理等级和额度。":
    "Configure gateway credentials and optionally set a model, reasoning effort, and quota.",
  "未收到密钥 ID，请先刷新列表确认创建结果，避免重复创建。":
    "No key ID was returned. Refresh the list to check whether the key was created before trying again.",
  "搜索模型名称或标识":
    "Search by model name or ID",
  "清空模型搜索":
    "Clear model search",
  "自定义 API Key 中不能包含空白或控制字符。":
    "Custom API keys cannot contain whitespace or control characters.",
  "自定义 API Key 不能超过 512 个 UTF-8 字节。":
    "Custom API keys cannot exceed 512 bytes in UTF-8.",
  "自定义 API Key 已存在，请更换或留空自动生成。":
    "This API key already exists. Use a different key or leave the field blank to generate one.",
  "请输入正数，使用小数点分隔；留空表示不限额。":
    "Enter a positive number with a decimal point if needed. Leave blank for no limit.",
  "折算后额度须在 1 至 9,007,199,254,740,991 Token 之间。":
    "The converted limit must be between 1 and 9,007,199,254,740,991 tokens.",
  "图片专用模型不能作为文本主模型，请选择文本模型或跟随请求。":
    "Image-only models cannot be the primary text model. Choose a text model or follow the request.",
  "当前归属成员不可用":
    "Current owner unavailable",
  "暂无可分配的活跃成员。":
    "No active members are available for assignment.",
  "保存密钥失败，请检查配置和服务连接。":
    "Could not save the key. Check the configuration and service connection.",
  "密钥已保存，归属设置失败。请编辑该密钥重新分配。":
    "Key saved, but assigning the owner failed. Edit this key to retry assignment.",
  "密钥已保存，列表刷新失败，请手动刷新。":
    "Key saved, but the list could not be refreshed. Refresh it manually.",
};
