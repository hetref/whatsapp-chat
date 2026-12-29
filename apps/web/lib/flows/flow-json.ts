import {
  FLOW_CATEGORIES,
  FLOW_COMPONENT_TYPES,
  FLOW_JSON_VERSION,
  createId,
  isChoiceType,
  type FlowBuilderConfig,
  type FlowComponent,
  type FlowComponentType,
  type FlowOption,
  type FlowScreen,
} from "./flow-types";

type JsonRecord = Record<string, unknown>;

const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]{0,59}$/;
const SCREEN_ID_PATTERN = /^[A-Z][A-Z0-9_]{0,59}$/;

export function validateFlowConfig(
  config: FlowBuilderConfig,
  category: string,
): string[] {
  const errors: string[] = [];

  if (!FLOW_CATEGORIES.includes(category as (typeof FLOW_CATEGORIES)[number])) {
    errors.push("Choose a supported Flow category.");
  }
  if (!config || !Array.isArray(config.screens) || config.screens.length === 0) {
    return [...errors, "A Flow must contain at least one screen."];
  }

  const screens = config.screens;
  const screenIds = new Set<string>();
  const terminalScreens = screens.filter((screen) => screen.terminal);

  if (screens.length > 10) errors.push("A Flow can contain at most 10 screens.");
  if (terminalScreens.length !== 1) errors.push("Choose exactly one final submission screen.");

  for (const screen of screens) {
    if (!SCREEN_ID_PATTERN.test(screen.id) || screen.id === "SUCCESS") {
      errors.push(`Screen "${screen.title}" has an invalid or reserved ID.`);
    }
    if (screenIds.has(screen.id)) errors.push(`Screen ID "${screen.id}" is duplicated.`);
    screenIds.add(screen.id);
    if (!screen.title.trim() || screen.title.length > 20) {
      errors.push(`Screen "${screen.id}" needs a title of 1–20 characters.`);
    }
    if (!Array.isArray(screen.components) || screen.components.length + 1 > 50) {
      errors.push(`Screen "${screen.title}" can contain at most 49 content components.`);
      continue;
    }

    const fieldNames = new Set<string>();
    for (const component of screen.components) {
      const componentErrors = validateComponent(component);
      errors.push(...componentErrors.map(
        (error) => `${screen.title} · ${component.type} "${component.label}": ${error}`,
      ));
      if (isInputType(component.type)) {
        if (!FIELD_NAME_PATTERN.test(component.name)) {
          errors.push(`${screen.title}: "${component.label}" needs a valid field name (lowercase letters, numbers, underscores).`);
        } else if (fieldNames.has(component.name)) {
          errors.push(`${screen.title}: field name "${component.name}" is duplicated.`);
        }
        fieldNames.add(component.name);
      }
    }
  }

  for (const screen of screens) {
    if (screen.terminal) {
      if (screen.nextScreenId) errors.push(`${screen.title}: the final screen cannot navigate to another screen.`);
    } else if (!screen.nextScreenId || !screenIds.has(screen.nextScreenId)) {
      errors.push(`${screen.title}: choose a valid next screen.`);
    } else if (screen.nextScreenId === screen.id) {
      errors.push(`${screen.title}: a screen cannot navigate to itself.`);
    }
  }

  if (terminalScreens.length === 1 && screens.length > 0) {
    const byId = new Map(screens.map((screen) => [screen.id, screen]));
    const visited = new Set<string>();
    let current: FlowScreen | undefined = screens[0];
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.terminal) break;
      current = current.nextScreenId ? byId.get(current.nextScreenId) : undefined;
    }
    if (!current?.terminal) errors.push("Navigation from the first screen must reach the final submission screen without a cycle.");
    if (visited.size !== screens.length) errors.push("Every screen must be reachable from the first screen.");
  }

  return [...new Set(errors)];
}

export function generateFlowJson(config: FlowBuilderConfig): JsonRecord {
  const screens = config.screens;
  const screenData = buildScreenData(screens);

  return {
    version: FLOW_JSON_VERSION,
    screens: screens.map((screen) => {
      const children = screen.components.map(toMetaComponent);
      const formChildren = [
        ...children,
        {
          type: "Footer",
          label: screen.terminal ? "Submit" : "Continue",
          "on-click-action": screen.terminal
            ? {
                name: "complete",
                payload: buildPayload(screen),
              }
            : {
                name: "navigate",
                next: { type: "screen", name: screen.nextScreenId },
                payload: buildPayload(screen),
              },
        },
      ];

      return {
        id: screen.id,
        title: screen.title,
        ...(screen.terminal ? { terminal: true, success: true } : {}),
        ...(screenData[screen.id] ? { data: screenData[screen.id] } : {}),
        layout: {
          type: "SingleColumnLayout",
          children: [{ type: "Form", name: "form", children: formChildren }],
        },
      };
    }),
  };
}

function buildScreenData(screens: FlowScreen[]): Record<string, JsonRecord> {
  const data: Record<string, JsonRecord> = {};
  for (const screen of screens) {
    if (screen.terminal || !screen.nextScreenId) continue;
    const destination = data[screen.nextScreenId] ?? {};
    for (const component of screen.components.filter((item) => isInputType(item.type))) {
      destination[component.name] = exampleFor(component);
    }
    data[screen.nextScreenId] = destination;
  }
  return data;
}

function exampleFor(component: FlowComponent): JsonRecord {
  if (component.type === "CheckboxGroup") {
    return {
      type: "array",
      items: { type: "string" },
      __example__: component.options[0]?.id ? [component.options[0].id] : [],
    };
  }
  if (component.type === "OptIn") {
    return { type: "boolean", __example__: false };
  }
  if (component.type === "TextInput" && component.inputType === "number") {
    return { type: "number", __example__: 123 };
  }
  if (component.type === "DatePicker") {
    return { type: "string", __example__: "2026-01-15" };
  }
  if (isChoiceType(component.type)) {
    return { type: "string", __example__: component.options[0]?.id || "OPTION_1" };
  }
  if (component.type === "TextInput" && component.inputType === "email") {
    return { type: "string", __example__: "name@example.com" };
  }
  if (component.type === "TextInput" && component.inputType === "phone") {
    return { type: "string", __example__: "+15555550123" };
  }
  return { type: "string", __example__: "Example" };
}

function buildPayload(screen: FlowScreen): JsonRecord {
  const payload: JsonRecord = {};
  for (const component of screen.components.filter((item) => isInputType(item.type))) {
    payload[component.name] = `\${form.${component.name}}`;
  }
  return payload;
}

function toMetaComponent(component: FlowComponent): JsonRecord {
  if (component.type === "TextHeading" || component.type === "TextBody") {
    return { type: component.type, text: component.text.trim() };
  }

  const result: JsonRecord = {
    type: component.type,
    name: component.name,
    label: component.label.trim(),
    ...(component.required ? { required: true } : {}),
    ...(component.helperText.trim() && (component.type === "TextInput" || component.type === "TextArea")
      ? { "helper-text": component.helperText.trim() }
      : {}),
  };

  if (component.type === "TextInput") {
    result["input-type"] = component.inputType;
    if (component.minChars > 0) result["min-chars"] = Number(component.minChars);
    if (component.maxChars > 0) result["max-chars"] = Number(component.maxChars);
  }
  if (component.type === "TextArea" && component.maxChars > 0) {
    result["max-length"] = Number(component.maxChars);
  }
  if (component.type === "DatePicker") {
    if (component.minDate) result["min-date"] = component.minDate;
    if (component.maxDate) result["max-date"] = component.maxDate;
  }
  if (component.type === "CheckboxGroup") {
    if (component.minSelections > 0) result["min-selected-items"] = Number(component.minSelections);
    if (component.maxSelections > 0) result["max-selected-items"] = Number(component.maxSelections);
  }
  if (component.type === "RadioButtonsGroup" || component.type === "CheckboxGroup" || component.type === "Dropdown") {
    result["data-source"] = component.options.map(({ id, title }) => ({ id, title }));
  }
  return result;
}

function validateComponent(component: FlowComponent): string[] {
  const errors: string[] = [];
  if (!FLOW_COMPONENT_TYPES.includes(component.type as FlowComponentType)) {
    return [`has an unsupported component type "${String(component.type)}".`];
  }
  if (component.type === "TextHeading" && (!component.text.trim() || component.text.length > 80)) {
    errors.push("Text Heading must be 1–80 characters.");
  }
  if (component.type === "TextBody" && (!component.text.trim() || component.text.length > 4096)) {
    errors.push("Text Body must be 1–4096 characters.");
  }
  if (isInputType(component.type) && !component.label.trim()) {
    errors.push(`${component.type} needs a label.`);
  }
  if ((component.type === "TextInput" || component.type === "TextArea") && component.helperText.length > 80) {
    errors.push(`${component.type} helper text can be at most 80 characters.`);
  }
  if ((component.type === "TextInput" || component.type === "TextArea") && component.label.length > 20) {
    errors.push(`${component.type} label can be at most 20 characters.`);
  }
  if (component.type !== "TextInput" && component.type !== "TextArea" &&
      isInputType(component.type) && component.label.length > 30) {
    errors.push(`${component.type} label can be at most 30 characters.`);
  }
  if ((component.type === "TextInput" || component.type === "TextArea") &&
      (!Number.isInteger(component.maxChars) || component.maxChars < 1 ||
        component.maxChars > (component.type === "TextArea" ? 600 : 80))) {
    errors.push(`${component.type} maximum character limit is invalid.`);
  }
  if (component.type === "TextInput" &&
      (!Number.isInteger(component.minChars) || component.minChars < 0 || component.minChars > component.maxChars)) {
    errors.push("Text Input minimum character limit is invalid.");
  }
  if (component.type === "DatePicker") {
    if (component.minDate && !isIsoDate(component.minDate)) errors.push("Date Picker minimum date must be YYYY-MM-DD.");
    if (component.maxDate && !isIsoDate(component.maxDate)) errors.push("Date Picker maximum date must be YYYY-MM-DD.");
    if (component.minDate && component.maxDate && component.minDate > component.maxDate) {
      errors.push("Date Picker minimum date must not be after the maximum date.");
    }
  }
  if (isChoiceType(component.type)) {
    if (component.options.length < 1 || component.options.length > 20) {
      errors.push(`${component.type} needs 1–20 options.`);
    }
    const ids = new Set<string>();
    component.options.forEach((option, index) => {
      const optionLabel = `Option ${index + 1}`;
      if (!/^[A-Z0-9_]{1,30}$/.test(option.id)) {
        errors.push(`${optionLabel} ID must use 1–30 uppercase letters, numbers, or underscores.`);
      }
      if (!option.title.trim() || option.title.length > 30) {
        errors.push(`${optionLabel} label must be 1–30 characters.`);
      }
      if (ids.has(option.id)) errors.push(`${optionLabel} ID "${option.id}" is duplicated.`);
      ids.add(option.id);
    });
  }
  if (component.type === "CheckboxGroup" &&
      (!Number.isInteger(component.minSelections) || !Number.isInteger(component.maxSelections) ||
        component.minSelections < 0 || component.maxSelections < 0 ||
        component.minSelections > 20 || component.maxSelections > 20 ||
        (component.maxSelections > 0 && component.minSelections > component.maxSelections))) {
    errors.push("Checkbox selection limits are invalid.");
  }
  return errors;
}

function isInputType(type: FlowComponentType): boolean {
  return type !== "TextHeading" && type !== "TextBody";
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Parses Meta Flow JSON (e.g. v7.3) back into an editable FlowBuilderConfig
 * so users can paste or import raw JSON directly into the visual Flow Builder.
 */
export function parseFlowJsonToConfig(
  rawJson: unknown,
): { config: FlowBuilderConfig; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: unknown = rawJson;
  if (typeof rawJson === "string") {
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      return {
        config: { screens: [] },
        errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : "Could not parse JSON"}`],
        warnings: [],
      };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      config: { screens: [] },
      errors: ['Flow JSON must be a JSON object with a "screens" array.'],
      warnings: [],
    };
  }

  const root = parsed as JsonRecord;
  if (!Array.isArray(root.screens) || root.screens.length === 0) {
    return {
      config: { screens: [] },
      errors: ['Flow JSON must contain a non-empty "screens" array.'],
      warnings: [],
    };
  }

  const validTypes = new Set<string>(FLOW_COMPONENT_TYPES);
  const validInputTypes = new Set(["text", "email", "number", "phone"]);
  const screens: FlowScreen[] = [];

  for (let sIdx = 0; sIdx < root.screens.length; sIdx += 1) {
    const rawScreen = root.screens[sIdx];
    if (!rawScreen || typeof rawScreen !== "object" || Array.isArray(rawScreen)) {
      errors.push(`Screen #${sIdx + 1} must be an object.`);
      continue;
    }
    const scr = rawScreen as JsonRecord;
    const screenId = typeof scr.id === "string" ? scr.id.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_") : "";
    const screenTitle = typeof scr.title === "string" ? scr.title.trim() : screenId;
    if (!screenId) {
      errors.push(`Screen #${sIdx + 1} is missing an "id".`);
      continue;
    }

    const layout = scr.layout && typeof scr.layout === "object" ? (scr.layout as JsonRecord) : null;
    const layoutChildren = Array.isArray(layout?.children) ? layout.children : [];

    const rawItems: unknown[] = [];
    for (const child of layoutChildren) {
      if (child && typeof child === "object" && (child as JsonRecord).type === "Form") {
        const formChildren = (child as JsonRecord).children;
        if (Array.isArray(formChildren)) {
          rawItems.push(...formChildren);
        }
      } else {
        rawItems.push(child);
      }
    }

    const components: FlowComponent[] = [];
    let nextScreenId: string | null = null;
    let footerCompletes = false;

    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
      const item = rawItem as JsonRecord;
      const type = String(item.type || "");

      if (type === "Footer") {
        const action = item["on-click-action"] && typeof item["on-click-action"] === "object"
          ? (item["on-click-action"] as JsonRecord)
          : null;
        if (action?.name === "complete") {
          footerCompletes = true;
        } else if (action?.name === "navigate") {
          const next = action.next && typeof action.next === "object" ? (action.next as JsonRecord) : null;
          if (typeof next?.name === "string" && next.name.trim()) {
            nextScreenId = next.name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
          }
        }
        continue;
      }

      if (!validTypes.has(type)) {
        warnings.push(`${screenTitle}: skipped unsupported component type "${type}".`);
        continue;
      }

      const compType = type as FlowComponentType;
      const text = typeof item.text === "string" ? item.text : "";
      const label = typeof item.label === "string" ? item.label : (text || compType);
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const rawInputType = String(item["input-type"] || "text").toLowerCase();
      const inputType = (validInputTypes.has(rawInputType) ? rawInputType : "text") as FlowComponent["inputType"];

      const options: FlowOption[] = Array.isArray(item["data-source"])
        ? item["data-source"]
            .filter((opt): opt is JsonRecord => Boolean(opt) && typeof opt === "object")
            .map((opt, idx) => {
              const rawId = typeof opt.id === "string" && opt.id.trim() ? opt.id.trim() : `OPTION_${idx + 1}`;
              const normalizedId = rawId
                .toUpperCase()
                .replace(/[^A-Z0-9_]+/g, "_")
                .replace(/^_+|_+$/g, "")
                .slice(0, 30) || `OPTION_${idx + 1}`;
              return {
                id: normalizedId,
                title: typeof opt.title === "string" && opt.title.trim() ? opt.title.trim() : `Option ${idx + 1}`,
              };
            })
        : [];

      const maxCharsRaw = compType === "TextArea"
        ? Number(item["max-length"] ?? item["max-chars"] ?? 600)
        : Number(item["max-chars"] ?? 80);

      components.push({
        id: createId(),
        type: compType,
        name,
        label,
        text: compType === "TextHeading" || compType === "TextBody" ? text : label,
        placeholder: "",
        helperText: typeof item["helper-text"] === "string" ? item["helper-text"] : "",
        required: Boolean(item.required),
        inputType,
        minChars: Number.isFinite(Number(item["min-chars"])) ? Number(item["min-chars"]) : 0,
        maxChars: Number.isFinite(maxCharsRaw) && maxCharsRaw > 0
          ? Math.floor(maxCharsRaw)
          : (compType === "TextArea" ? 600 : 80),
        minDate: typeof item["min-date"] === "string" ? item["min-date"] : "",
        maxDate: typeof item["max-date"] === "string" ? item["max-date"] : "",
        minSelections: Number.isFinite(Number(item["min-selected-items"])) ? Number(item["min-selected-items"]) : 0,
        maxSelections: Number.isFinite(Number(item["max-selected-items"])) ? Number(item["max-selected-items"]) : 0,
        options: isChoiceType(compType) ? options : [],
      });
    }

    const isTerminal = Boolean(scr.terminal) || footerCompletes || !nextScreenId;
    screens.push({
      id: screenId,
      title: screenTitle,
      components,
      nextScreenId: isTerminal ? null : nextScreenId,
      terminal: isTerminal,
    });
  }

  return {
    config: { screens },
    errors,
    warnings,
  };
}
