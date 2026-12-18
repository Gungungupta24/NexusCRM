// The `subscriptions` queue has a single, repeating job: look for plans that end.
import { createLazyQueue } from "./queue.js";

export const SUBSCRIPTIONS_QUEUE = "subscriptions";
export const CHECK_EXPIRIES_JOB = "check-expiries";

const lazyQueue = createLazyQueue(SUBSCRIPTIONS_QUEUE);
export const getSubscriptionsQueue = lazyQueue.get;
export const closeSubscriptionsQueue = lazyQueue.close;
