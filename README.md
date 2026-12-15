# Batteries Not Included

**Everything you need. Before you need it.** Text a photo of the box or send the product name to see what is missing. The private household Board collects what to buy and what to do. Text **SHOP**, **TONIGHT 45 minutes**, or **BOARD**. The Board can print a private preparation guide and a separate battery shopping sheet.

[Text START](sms:+14152946420?&body=START) · [Try a sample household](https://batteries.kinganlogic.com/try/) · [Privacy](https://batteries.kinganlogic.com/privacy) · [Machine services](https://batteries.kinganlogic.com/capabilities/machines)

## Consumer release 0.11.14

Text **PREP 1** to see an open preparation task for item 1. **EVIDENCE 1** shows the passages saved for that item and its source link, when available. Send a clearer label photo with **PHOTO 1** in its caption or reply with the photo directly to the PREP message. If the item has changed or the label identifies a different product, BNI asks you to select the item again.

Text **SHOPPING INVITE** to share missing battery sizes and quantities with one adult. Forward the four-hour invitation yourself. Your helper texts the code and can report quantities found or an item they cannot find. Text **HELPER STATUS** to check their progress, **RECEIVED 2 AA** when the supplies arrive and **AVAILABLE 2 AA** when those cells are ready to use. **REVOKE HELPER** closes the connection.

The timed plan uses the household list and shows missing supplies, hands-on work and charging that can run in parallel. Manufacturer charging instructions and estimates remain distinct. The 2026 Christmas landing switches to everyday readiness after December 25 in the visitor's time zone.

Run `npm ci`, `npm run check` and `npx wrangler deploy --dry-run --outdir /tmp/bni-consumer-build` to build this release. Run `node scripts/household-acceptance.mjs` and `node scripts/board-acceptance.mjs` with the Playwright browsers installed for local browser acceptance. The checked-in demonstration and Board modules are included in the Worker build. The configuration for the independently operated machine Worker and private operational settings are maintained separately.

[Consumer production](https://batteries.kinganlogic.com/) · [Machine instructions and availability](https://batteries.kinganlogic.com/readiness/llms.txt) · [Public evidence](https://batteries.kinganlogic.com/evidence/) · [Ship log](SHIP-LOG.md)
