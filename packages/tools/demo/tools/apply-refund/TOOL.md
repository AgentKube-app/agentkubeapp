---
name: apply-refund
description: Apply an approved refund to an invoice. Reduces the remaining balance by the amount (not below zero) and records the reason. Use only after the refund is approved.
kind: sql
connection: DEMO_DATABASE_URL
args:
  invoice: { type: string, description: The invoice number, with or without the INV- prefix }
  amount: { type: number, description: The refund amount in dollars }
  reason: { type: string, description: Why the refund was given, required: false }
---

```sql
update demo_invoices
set balance = greatest(balance - :amount, 0),
    status = case when greatest(balance - :amount, 0) = 0 then 'paid' else status end
where lower(invoice) = case when lower(:invoice) like 'inv-%' then lower(:invoice) else 'inv-' || lower(:invoice) end
returning invoice, service, amount::float as amount, insurance_paid::float as insurance_paid, balance::float as new_balance, status, :amount::numeric::float as refunded, :reason::text as reason
```

An empty result means no such invoice. Tell the patient the new balance from the result, not the one you remember.
