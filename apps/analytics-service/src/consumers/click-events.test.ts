import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKafka } from '@repo/messaging';
import { startClickEventConsumer } from './click-events.js';
import { parseEnv } from '../config/env.js';

afterEach(()=>{vi.useRealTimers();});
function setup(){
 const consumer={connect:vi.fn(async()=>{}),subscribe:vi.fn(async()=>{}),run:vi.fn<(options: unknown) => Promise<void>>(async()=>{}),stop:vi.fn(async()=>{}),disconnect:vi.fn(async()=>{}),on:vi.fn(),events:{CRASH:'crash'}};
 const log={info:vi.fn(),warn:vi.fn()};
 const stop=startClickEventConsumer(log,parseEnv({}),consumer as unknown as ReturnType<ReturnType<typeof createKafka>['consumer']>);
 return{consumer,log,stop};
}
describe('validation-only consumer',()=>{
 it('validates messages, handles malformed payloads, and never enables offset commits',async()=>{
  vi.useFakeTimers();const{consumer,log,stop}=setup();await vi.advanceTimersByTimeAsync(1);
  expect(consumer.subscribe).toHaveBeenCalledWith({topic:'url.clicks',fromBeginning:true});
  const options=consumer.run.mock.calls[0]?.[0] as unknown as {autoCommit:boolean;eachMessage:(input:{message:{value:Buffer|null}})=>Promise<void>};
  expect(options.autoCommit).toBe(false);
  for(const value of [JSON.stringify({version:1,eventId:randomUUID(),shortCode:'Ab123Z',timestamp:new Date().toISOString(),source:'link'}),'{bad',JSON.stringify({version:2}), 'x'.repeat(5000)])await options.eachMessage({message:{value:Buffer.from(value)}});
  await vi.advanceTimersByTimeAsync(30000);
  expect(log.info).toHaveBeenCalledWith(expect.stringContaining('processed=1, invalid=3'));
  await stop();expect(consumer.stop).toHaveBeenCalledTimes(1);expect(consumer.disconnect).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
 });
 it('retries failed startup, sanitizes errors and cancels retries during shutdown',async()=>{
  vi.useFakeTimers();const{consumer,log,stop}=setup();consumer.subscribe.mockRejectedValueOnce(new Error('private credentials'));
  await vi.advanceTimersByTimeAsync(1);expect(log.warn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);expect(consumer.connect).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(log.warn.mock.calls)).not.toContain('credentials');
  const closing=stop();expect(stop()).toBe(closing);await closing;expect(vi.getTimerCount()).toBe(0);
 });
});
