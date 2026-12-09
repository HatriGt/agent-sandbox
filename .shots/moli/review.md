**Approve with changes** · 1 high · 2 medium · 1 low

The currency propagation moves from `SectionService.recalc` into an `after UPDATE` handler on Deals, so a section row created before the deal's currency is set now inherits it on the next save. The handler reads every section of the deal in one query where the old path issued one per section.

```findings
high | srv/deal-service.js:94 | propagateCurrency writes LIMIT_CURRENCY_CD without the tenant filter; a shared-schema tenant sees another tenant's sections
medium | srv/deal-service.js:88 | the after UPDATE handler runs on every PATCH, including status-only changes; guard on req.data.currency_code
medium | test/deal-service.test.js | no test covers a section whose currency is already set; the handler must leave it alone
low | db/schema.cds:41 | LIMIT_CURRENCY_CD stays String(3) while Deals.currency_code is a Currency association
```

```flow
PATCH /Deals(ID) -> before UPDATE validateDeal ✓ -> dealSrv.update ✓ -> after UPDATE propagateCurrency ✓ -> 200
```

```stats
HANA queries per save: 3 | -11! | was 14 on develop
Handler time p95: 42ms | -118ms! | 20 saves, hybrid profile
Sections touched: 7 | | where LIMIT_CURRENCY_CD was empty
Tests: 128 passed | +4 | 2.1 s
```

```chart
{"type":"bar","title":"Queries per deal save","unit":"queries","labels":["develop · 8787d72","this PR · 24d637c"],"values":[14,3]}
```

```graph
(PATCH /Deals) -> validateDeal -> dealSrv.update -> {currency changed?} -|yes|-> propagateCurrency -> Sections.LIMIT_CURRENCY_CD -> ((200))
{currency changed?} -|no|-> ((200))
dealSrv.update -> cache.invalidate -> ((200))
```

```diffstat
srv/deal-service.js +41 -3
srv/handlers/sections.js +0 -18
db/schema.cds +2 -0
test/deal-service.test.js +36 -0
```

```tests
128 passed, 0 failed, 1 skipped in 2.1s
```

```timeline
09:14 | PR opened against develop
09:16 | Review run started on freestyle-a ✓
09:19 | Tests green, 128 passed ✓
09:21 | Tenant filter missing in propagateCurrency ✗
09:22 | Review posted
```

```compare
## Guard in the handler (recommended)
+ one line: return unless req.data.currency_code changed
+ no extra read on status-only saves
- the handler still registers on every UPDATE
## Move to a dedicated action
+ explicit, callable from the UI
- a second entry point to secure and test
~ the UI change is out of this PR's scope
```
