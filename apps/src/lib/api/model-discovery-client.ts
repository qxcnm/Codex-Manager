import type {
  ModelDiscoveryList,
  ModelDiscoveryTask,
  ModelDiscoveryUpdateInput,
} from "@/types/model-discovery";
import { invoke, withAddr } from "./transport";

export const modelDiscoveryClient = {
  async list(addr?: string | null): Promise<ModelDiscoveryList> {
    const result = await invoke<ModelDiscoveryList>(
      "service_model_discovery_list",
      withAddr({ ...(addr === undefined ? {} : { addr: addr || null }) }),
    );
    // A missing task list must only fail the sync control, not the entire page.
    if (!Array.isArray(result?.items) || result.items.some((task) => !task || typeof task.sourceId !== "string")) {
      throw new Error("Invalid modelDiscovery/list response");
    }
    return result;
  },

  update(
    input: ModelDiscoveryUpdateInput,
    addr?: string | null,
  ): Promise<ModelDiscoveryTask> {
    return invoke<ModelDiscoveryTask>(
      "service_model_discovery_update",
      withAddr({
        ...input,
        ...(addr === undefined ? {} : { addr: addr || null }),
      }),
      { retries: 0 },
    );
  },
};
