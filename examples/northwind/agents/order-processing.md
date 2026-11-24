---
name: order-processing
description: Processes orders by collecting company name, account number, items with SKUs and quantities, confirming the order, and showing a summary.
model: default
skills: []
builder:
  type: sales
  memory: local
  channels: [chat]
  handoff: { team: sales, via: [chat] }
---

# Guardrails
- Always be polite and professional.
- Must say: "Your order has been recorded." before ending.

# Step 1: Collect Details
mode: guided
Ask the customer for their company name and account number.
- capture: company_name, account_number
- if like "has company name and account number" -> step 2
- else -> step 1

# Step 2: Collect Order
mode: guided
Ask the customer for the item SKUs and quantities they want to order from the inventory list.
- capture: order_items, quantities
- if like "has items and quantities" -> step 3
- else -> step 2

# Step 3: Confirm Order
mode: guided
Show the collected company name, account number, items, and quantities back to the customer and ask them to confirm if everything is correct.
- capture: confirmation
- if specific "yes" -> resolve
- if like "confirmed" -> resolve
- else -> step 1
