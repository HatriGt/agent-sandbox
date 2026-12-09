```graph
Clear All / UnClear All -> _setAllClearable -> oBinding.suspend -> {row already in target state?} -|no|-> setProperty x2 (no change event) -> oBinding.resume
{row already in target state?} -|yes|-> oBinding.resume
oBinding.resume -> {iChanged > 0?} -|yes|-> oModel.refresh(true) -> calculateClearingAmnDifference -> oModel.refresh(true) again
{iChanged > 0?} -|no|-> End
```
