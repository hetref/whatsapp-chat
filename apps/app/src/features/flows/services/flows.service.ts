import { apiFetch } from "@/src/services/api/api-client";
import type {
  SubmissionsApiResponse,
  WhatsAppFlowSummary,
} from "../types/flows.types";

export const flowsApi = {
  getFlows: () =>
    apiFetch<{ success: boolean; data: WhatsAppFlowSummary[] }>("/api/flows"),

  getSubmissions: (params?: {
    type?: "all" | "flows" | "templates";
    search?: string;
    flowId?: string;
  }) => {
    const sp = new URLSearchParams();
    if (params?.type) sp.set("type", params.type);
    if (params?.search) sp.set("search", params.search);
    if (params?.flowId && params.flowId !== "all") sp.set("flowId", params.flowId);
    const qs = sp.toString();
    return apiFetch<SubmissionsApiResponse>(
      `/api/submissions${qs ? `?${qs}` : ""}`
    );
  },

  sendTestSubmissionEmail: () =>
    apiFetch<{ success: boolean; sentTo: string; message: string }>(
      "/api/submissions/test-email",
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    ),
};
