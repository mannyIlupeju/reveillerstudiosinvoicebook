export type Currency = 'USD' | 'EUR' | 'GBP' | 'CNY';
export type Role = 'OWNER' | 'EDITOR' | 'VIEWER';
export type User = { id: string; email: string; name: string; role: Role; active: boolean; createdAt: string };

export type Receipt = { id: string; filename: string; mimeType: string; size: number; createdAt: string };
export type Txn = {
  id: string;
  type: 'EXPENSE' | 'INCOME';
  amountCents: number;
  date: string;
  party: string;
  category: string;
  description: string;
  line: string;
  runId: string | null;
  supplierId: string | null;
  originalAmountCents: number | null;
  originalCurrency: Currency | null;
  fxRate: string | number | null;
  runPayment: 'DEPOSIT' | 'FINAL' | null;
  source: 'APP' | 'RECURRING' | 'INVOICE' | 'SHOPIFY' | 'IMPORT';
  invoiceId: string | null;
  createdById: string | null;
  createdAt: string;
  receipts: Receipt[];
};

export type HistoryCost = { id: string; date: string | null; amountCents: number; party: string; description: string; category: string };
export type Run = {
  id: string;
  name: string;
  line: string;
  status: string;
  units: number;
  date: string;
  retailPriceCents: number | null;
  wholesalePriceCents: number | null;
  notes: string;
  source: 'APP' | 'IMPORT';
  supplierId: string | null;
  quotedAmountCents: number | null;
  quotedCurrency: string;
  quotedCadCents: number | null;
  historyCosts: HistoryCost[];
  sellableUnits: number | null;
  targetMarginPct: string | number;
  costSheet: { count: number; totalCadCents: number; estimateCadCents: number };
};

export type Rule = {
  id: string;
  party: string;
  amountCents: number;
  frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  nextDue: string;
  category: string;
  line: string;
  description: string;
  active: boolean;
};

export type Item = { description: string; quantity: number; unitPriceCents: number };
export type Invoice = {
  id: string;
  kind: 'RECEIVABLE' | 'PAYABLE';
  number: string;
  party: string;
  clientEmail: string;
  items: Item[];
  amountCents: number;
  category: string;
  line: string;
  issueDate: string;
  dueDate: string;
  status: 'OPEN' | 'PAID' | 'VOID';
  paidDate: string | null;
  notes: string;
  publicToken: string | null;
  shopifyInvoiceUrl: string | null;
  payLinkReady: boolean;
  sentAt: string | null;
  supplierId: string | null;
  runId: string | null;
  originalAmountCents: number | null;
  originalCurrency: Currency | null;
  fxRate: string | number | null;
};

export type Settings = {
  businessName: string;
  businessEmail: string;
  businessAddress: string;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  paymentTermsDays: number;
  chargeTax: boolean;
  invoiceFooter: string;
};

export type InventoryItem = {
  shopifyVariantId: string;
  shopifyProductId: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  productType: string;
  productStatus: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | string;
  imageUrl: string | null;
  priceCents: number;
  quantity: number;
  tracked: boolean;
  shopifyUnitCostCents: number | null;
  unitCostCents: number | null;
  runId: string | null;
  lowStockAt: number | null;
  syncedAt: string;
};
export type SyncStatus = { at: string | null; ok: boolean | null; error: string | null; count: number };

export type Supplier = {
  id: string; name: string; contact: string; platform: string; email: string; website: string; notes: string; archived: boolean;
  paidCents: number; paymentCount: number; owedCents: number; runCount: number; lastPaid: string | null;
};

export type OrderStage = 'TODO' | 'PACKING' | 'PACKED';
export type ShopOrder = {
  id: string;
  name: string;
  createdAt: string;
  financialStatus: string;
  fulfillmentStatus: string;
  note: string;
  tags: string[];
  itemCount: number;
  totalCents: number;
  currency: string;
  shipping: string | null;
  items: { id: string; title: string; variant: string; sku: string; quantity: number; unfulfilled: number; image: string | null }[];
  tracking: { number: string | null; company: string | null; url: string | null; at: string }[];
  customer: { email: string; name: string; address: string[]; phone: string } | null;
  adminUrl: string | null;
  task: { stage: OrderStage; assignedTo: string | null; note: string; updatedAt: string | null };
};
export type OrderSummary = { configured: boolean; count: number; packed: number; overdue: number; orders: ShopOrder[]; error: string | null };

export type StockItem = {
  id: string;
  name: string;
  category: string;
  size: string;
  colour: string;
  quantity: number;
  priceCents: number | null;
  currency: 'CAD' | 'USD';
  priceCadCents: number | null;
  fxRate: string | number | null;
  priceKind: 'COST' | 'RETAIL';
  supplierId: string | null;
  supplierName: string | null;
  sku: string;
  notes: string;
  photoIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type CostLine = {
  id: string;
  runId: string;
  category: string;
  description: string;
  supplierId: string | null;
  supplierName: string | null;
  basis: 'RUN' | 'UNIT';
  quantity: string | number;
  unit: string;
  unitPriceCents: string | number;
  currency: 'CAD' | 'USD';
  wastePct: string | number;
  fxRate: string | number | null;
  totalCents: number;
  totalCadCents: number;
  stage: 'ESTIMATE' | 'ACTUAL';
  date: string;
  txnId: string | null;
  txnAmountCents: number | null;
  notes: string;
};
export type UnlinkedCost = {
  id: string; date: string; amountCents: number; party: string; description: string; category: string;
  originalAmountCents: number | null; originalCurrency: string | null; runPayment: 'DEPOSIT' | 'FINAL' | null;
};
