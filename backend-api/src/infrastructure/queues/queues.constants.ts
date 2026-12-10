export const QUEUE_NAMES = {
  OUTBOUND_CALLS: 'outbound-calls',
  POST_CALL_PROCESSING: 'post-call-processing',
} as const;

export const JOB_NAMES = {
  DISPATCH_OUTBOUND_CALL: 'dispatch-outbound-call',
  PROCESS_POST_CALL: 'process-post-call',
} as const;

export const CALL_QUEUE_PORT = Symbol('CALL_QUEUE_PORT');
