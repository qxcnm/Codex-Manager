"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  connectionFeedback,
  connectionHint,
  connectionMetrics,
  connectionRejection,
  connectionResult,
  type ConnectionAttempt,
} from "@/lib/aggregate-api-connection";
import { accountClient } from "@/lib/api/account-client";
import {
  buildAggregateApiListQueryKey,
  normalizeQueryServiceAddress,
} from "@/lib/api/account-query-keys";
import { getAppErrorMessage } from "@/lib/api/transport";
import { useI18n } from "@/lib/i18n/provider";
import { useAppStore } from "@/lib/store/useAppStore";
import type { AggregateApi } from "@/types/api-key";

type Target = {
  addr: string | null;
  id: string;
  name: string;
  previousTestAt: number;
  upstreamModel?: string;
};

function rowKey(addr: string | null, id: string) {
  return JSON.stringify([addr, id]);
}

export function useAggregateApiConnectionTests(serviceAddr: string | null, ready: boolean) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  // Rows can be filtered out while requests are running. Keep the lock and the
  // last safe result at page level, scoped to the service that started the test.
  const pending = useRef(new Set<string>());
  const [attempts, setAttempts] = useState(new Map<string, ConnectionAttempt>());

  const mutation = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async ({ id, addr, upstreamModel }: Target) => {
      try {
        const result = await accountClient.testAggregateApiConnection(id, addr, upstreamModel);
        return connectionResult(id, result);
      } catch (error) {
        // Keep raw provider and RPC errors out of the mutation cache as well.
        return connectionRejection(getAppErrorMessage(error, ""));
      }
    },
    // Hook-level callbacks run for every request, including out-of-order replies.
    onSettled: (result, _error, { id, addr, name, previousTestAt, upstreamModel }) => {
      const key = rowKey(addr, id);
      pending.current.delete(key);
      const feedback = result ?? { status: "unknown" };
      setAttempts((current) => new Map(current).set(key, { previousTestAt, upstreamModel, feedback }));
      void queryClient.invalidateQueries({ queryKey: buildAggregateApiListQueryKey(addr) });
      if (normalizeQueryServiceAddress(useAppStore.getState().serviceStatus.addr) !== addr) return;

      const description = [name, upstreamModel, connectionMetrics(feedback), connectionHint(feedback, t)]
        .filter(Boolean).join(" · ");
      if (feedback.status === "success") {
        toast.success(t("连通性测试成功"), { description });
      } else if (feedback.status === "unknown") {
        toast.warning(t("测试结果未知"), { description });
      } else {
        toast.error(feedback.status === "missing" ? t("路由缺失") : t("连通性测试失败"), { description });
      }
    },
  });

  function modelFor(api: AggregateApi) {
    const selected = attempts.get(rowKey(serviceAddr, api.id))?.upstreamModel;
    return selected && api.probeModels.includes(selected) ? selected : api.probeModels[0];
  }

  function lastTestAt(api: AggregateApi, previous?: ConnectionAttempt) {
    return Math.max(
      api.lastTestAt ?? 0,
      previous?.previousTestAt ?? 0,
      previous?.feedback.testedAt ?? 0,
    );
  }

  function selectModel(api: AggregateApi, upstreamModel: string) {
    const key = rowKey(serviceAddr, api.id);
    if (pending.current.has(key) || !api.probeModels.includes(upstreamModel)) return;
    setAttempts((current) => new Map(current).set(key, {
      previousTestAt: lastTestAt(api, current.get(key)),
      upstreamModel,
      feedback: { status: "untested" },
    }));
  }

  function test(api: AggregateApi) {
    const key = rowKey(serviceAddr, api.id);
    if (!ready || !api.modelSlugs.length || pending.current.has(key)) return;
    pending.current.add(key);
    const previousTestAt = lastTestAt(api, attempts.get(key));
    const upstreamModel = modelFor(api);
    setAttempts((current) => new Map(current).set(key, { previousTestAt, upstreamModel, feedback: { status: "testing" } }));
    mutation.mutate({ addr: serviceAddr, id: api.id, name: api.supplierName || api.id, previousTestAt, upstreamModel });
  }

  function feedbackFor(api: AggregateApi) {
    return connectionFeedback(api, attempts.get(rowKey(serviceAddr, api.id)));
  }

  function routesAdded(api: AggregateApi) {
    const key = rowKey(serviceAddr, api.id);
    setAttempts((current) => {
      const attempt = current.get(key);
      if (connectionFeedback(api, attempt).status !== "missing") return current;
      // A newly usable route has not passed a test just because an old one did.
      return new Map(current).set(key, {
        previousTestAt: Math.max(api.lastTestAt ?? 0, attempt?.previousTestAt ?? 0),
        feedback: { status: "untested" },
      });
    });
  }

  return { test, modelFor, selectModel, feedbackFor, routesAdded };
}
