export interface ApprovalDisplay {
  label: string;
  title: string;
  sourceQuote?: string;
  icon?: 'calendar';
  facts: Array<{ label: string; text: string } | { label: string; from: string; to: string }>;
}
