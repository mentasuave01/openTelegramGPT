import manifest from "../plugins/open-telegram-gpt/plugin.json";

export const pluginId = manifest.name;
export const pluginName = manifest.extensions["com.openai"].interface.displayName;
export const pluginVersion = manifest.version;
