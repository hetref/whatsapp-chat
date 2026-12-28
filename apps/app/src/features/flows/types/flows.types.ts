export type FlowStatus = "DRAFT" | "PUBLISHED" | "DEPRECATED";

export interface WhatsAppFlowSummary {
  id: string;
  name: string;
  description: string | null;
  category: string;
  status: FlowStatus;
  metaFlowId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FlowSubmissionItem {
  id: string;
  type: "flow";
  itemType?: "flow";
  flowId: string;
  flowName: string;
  metaFlowId: string | null;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  responseData: Record<string, unknown>;
  submittedAt: string;
  messageId: string;
}

export interface TemplateSubmissionItem {
  id: string;
  type: "template";
  itemType?: "template";
  templateName: string;
  buttonText: string;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  content: string;
  submittedAt: string;
}

export type CombinedSubmissionItem =
  | (FlowSubmissionItem & { itemType: "flow" })
  | (TemplateSubmissionItem & { itemType: "template" });

export interface SubmissionsApiResponse {
  success: boolean;
  emailNotifications?: {
    configured: boolean;
    ownerEmail: string | null;
    submitterEnabled: boolean;
    reason?: string;
  };
  stats: {
    totalFlowSubmissions: number;
    totalTemplateResponses: number;
    todayCount: number;
    uniqueFlowsCount: number;
  };
  flows: { id: string; name: string; metaFlowId: string | null }[];
  data: {
    all: CombinedSubmissionItem[];
    flowSubmissions: FlowSubmissionItem[];
    templateSubmissions: TemplateSubmissionItem[];
  };
}
