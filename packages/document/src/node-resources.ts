import { constants } from 'node:buffer';
import { getHeapStatistics } from 'node:v8';
import { installDocumentResourceBudget } from './resource-budget.js';
installDocumentResourceBudget((amplification) => {
  const heap = getHeapStatistics();
  const available = Math.min(
    process.availableMemory(),
    Math.max(0, heap.heap_size_limit - heap.used_heap_size)
  );
  return Math.max(0, Math.floor(Math.min(constants.MAX_LENGTH, available / amplification)));
});
