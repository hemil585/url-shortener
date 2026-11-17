import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKafka } from '@repo/messaging';
import { startClickEventConsumer } from './click-events.js';
import { parseEnv as parseActualEnv } from '../config/env.js';
const mongo = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test' };
const parseEnv = (values: Record<string, string | undefined>) => parseActualEnv({ ...mongo, ...values });

afterEach(()=>{vi.useRealTimers();});
function setup(unavailable = false){
 const consumer={connect:vi.fn(async()=>{}),subscribe:vi.fn(async()=>{}),run:vi.fn<(options: unknown) => Promise<void>>(async()=>{}),stop:vi.fn(async()=>{}),disconnect:vi.fn(async()=>{}),commitOffsets:vi.fn(async()=>{}),on:vi.fn(),events:{CRASH:'crash',DISCONNECT:'disconnect',GROUP_JOIN:'join'}};
 const log={info:vi.fn(),warn:vi.fn()};const sink={verify:vi.fn(async()=>{}),insert:vi.fn(async()=>{})};const ready=vi.fn();
 if(unavailable) sink.verify.mockRejectedValueOnce(new Error('private credentials'));
 const stop=startClickEventConsumer(log,parseEnv({}),consumer as unknown as ReturnType<ReturnType<typeof createKafka>['consumer']>,sink,ready);
 return{consumer,log,stop,sink,ready};
}
describe('ingestion consumer lifecycle',()=>{
 it('verifies storage before Kafka, disables automatic offsets and closes cleanly',async()=>{
  vi.useFakeTimers();const{consumer,sink,stop}=setup();await vi.advanceTimersByTimeAsync(1);
  expect(sink.verify.mock.invocationCallOrder[0]).toBeLessThan(consumer.connect.mock.invocationCallOrder[0]!);
  expect(consumer.subscribe).toHaveBeenCalledWith({topic:'url.clicks',fromBeginning:true});
  expect(consumer.run).toHaveBeenCalledWith(expect.objectContaining({autoCommit:false,eachBatchAutoResolve:false,partitionsConsumedConcurrently:1,eachBatch:expect.any(Function)}));
  await stop();expect(consumer.stop).toHaveBeenCalledTimes(1);expect(consumer.disconnect).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
 });
 it('does not start Kafka while ClickHouse is unavailable, retries safely, and cancels shutdown timers',async()=>{
  vi.useFakeTimers();const{consumer,stop,ready}=setup(true);
  await vi.advanceTimersByTimeAsync(1);expect(consumer.connect).not.toHaveBeenCalled();expect(ready).toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(5000);expect(consumer.connect).toHaveBeenCalledTimes(1);
  const closing=stop();expect(stop()).toBe(closing);await closing;expect(vi.getTimerCount()).toBe(0);
 });
});
