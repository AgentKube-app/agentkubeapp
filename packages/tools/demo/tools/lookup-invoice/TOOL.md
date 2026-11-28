---
name: lookup-invoice
description: Look up one invoice by number (e.g. INV-24011 or 24011), optionally checking the patient name. Returns service, amount, what insurance paid, the balance and status.
kind: sql
connection: DEMO_DATABASE_URL
args:
  invoice: { type: string, description: The invoice number, with or without the INV- prefix }
  name: { type: string, description: The patient's name, to confirm the invoice belongs to them, required: false }
---

```sql
select i.invoice, p.name as patient, to_char(i.date, 'YYYY-MM-DD') as date, i.service,
       i.amount::float as amount, i.insurance_paid::float as insurance_paid, i.balance::float as balance, i.status
from demo_invoices i join demo_patients p on p.id = i.patient_id
where lower(i.invoice) = case when lower(:invoice) like 'inv-%' then lower(:invoice) else 'inv-' || lower(:invoice) end
  and (:name is null or lower(p.name) like '%' || lower(:name) || '%')
```

An empty result means no such invoice for that patient; say so and ask them to check the statement.
