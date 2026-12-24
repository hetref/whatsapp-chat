export interface TemplateButtonComponent {
  type: string;
  text: string;
  url?: string;
  phone_number?: string;
  flow_id?: string;
}

export interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
  example?: Record<string, unknown>;
  buttons?: TemplateButtonComponent[];
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  components: TemplateComponent[];
  quality_score?: { score?: string };
  rejected_reason?: string;
  formatted_components?: {
    header: TemplateComponent | null;
    body: TemplateComponent | null;
    footer: TemplateComponent | null;
    buttons: TemplateButtonComponent[];
  };
}
