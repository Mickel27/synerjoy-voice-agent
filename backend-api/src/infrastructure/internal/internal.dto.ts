import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class ResolveInboundCallDto {
  @ApiProperty({ example: 'inbound-_+573001234567_ab12cd' })
  @IsString()
  @MinLength(1)
  roomName!: string;

  @ApiPropertyOptional({ example: '+573001234567' })
  @IsOptional()
  @IsString()
  fromNumber?: string;

  @ApiPropertyOptional({ example: '+14155550100' })
  @IsOptional()
  @IsString()
  toNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  livekitSipCallId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trunkId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  participantIdentity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tenantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tenantSlug?: string;

  @ApiPropertyOptional({ enum: ['intent', 'rag'] })
  @IsOptional()
  @IsIn(['intent', 'rag'])
  agentType?: 'intent' | 'rag';

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  sipHeaders?: Record<string, string>;
}

export class AuthorizeDialerCallDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  callId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  tenantId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  campaignId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  contactId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  destinationE164!: string;

  @ApiProperty({ enum: ['intent', 'rag'] })
  @IsIn(['intent', 'rag'])
  agentType!: 'intent' | 'rag';
}

export class TokenUsageItemDto {
  @ApiProperty({ example: 'google' })
  @IsString()
  provider!: string;

  @ApiProperty({ example: 'gemini-2.5-flash' })
  @IsString()
  model!: string;

  @ApiProperty({ enum: ['stt', 'llm', 'tts', 'embedding'] })
  @IsIn(['stt', 'llm', 'tts', 'embedding'])
  operation!: 'stt' | 'llm' | 'tts' | 'embedding';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  inputTokens?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  outputTokens?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  sttSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  ttsCharacters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedCostUsd?: number;
}

export class NegotiationReportDto {
  @ApiProperty()
  @IsBoolean()
  identityVerified!: boolean;

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  offersPresented?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  objectionsDetected?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ragChunkIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  summary?: string;
}

export class PaymentAgreementReportDto {
  @ApiProperty({ example: 1480000 })
  @IsNumber()
  @Min(1)
  agreedAmountCop!: number;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  discountPct?: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  installmentsCount!: number;

  @ApiProperty({ example: '2026-12-20' })
  @IsString()
  @MinLength(8)
  firstDueDate!: string;

  @ApiPropertyOptional({ example: 'PSE' })
  @IsOptional()
  @IsString()
  paymentChannel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class RecordCallReportDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  tenantId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  campaignId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  agentId?: string;

  @ApiProperty({ enum: ['intent', 'rag'] })
  @IsIn(['intent', 'rag'])
  agentType!: 'intent' | 'rag';

  @ApiPropertyOptional({ enum: ['outbound', 'inbound'], default: 'outbound' })
  @IsOptional()
  @IsIn(['outbound', 'inbound'])
  direction?: 'outbound' | 'inbound';

  @ApiProperty({
    enum: [
      'initiated',
      'ringing',
      'answered',
      'completed',
      'busy',
      'no_answer',
      'voicemail',
      'failed',
      'transferred',
    ],
  })
  @IsIn([
    'initiated',
    'ringing',
    'answered',
    'completed',
    'busy',
    'no_answer',
    'voicemail',
    'failed',
    'transferred',
  ])
  status!:
    | 'initiated'
    | 'ringing'
    | 'answered'
    | 'completed'
    | 'busy'
    | 'no_answer'
    | 'voicemail'
    | 'failed'
    | 'transferred';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fromNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  toNumber?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  livekitRoomName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  livekitSipCallId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sipHangupCause?: string;

  @ApiPropertyOptional({ enum: ['unknown', 'human', 'machine', 'fax'] })
  @IsOptional()
  @IsIn(['unknown', 'human', 'machine', 'fax'])
  amdResult?: 'unknown' | 'human' | 'machine' | 'fax';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dispositionCode?: string;

  @ApiProperty({ example: 94 })
  @IsNumber()
  @Min(0)
  durationSeconds!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  billableSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedCostUsd?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  leaseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  concurrencyResource?: string;

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  transcript?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  sipHeaders?: Record<string, string>;

  @ApiPropertyOptional({ type: NegotiationReportDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NegotiationReportDto)
  negotiation?: NegotiationReportDto;

  @ApiPropertyOptional({ type: PaymentAgreementReportDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentAgreementReportDto)
  paymentAgreement?: PaymentAgreementReportDto;

  @ApiPropertyOptional({ type: [TokenUsageItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TokenUsageItemDto)
  tokenUsage?: TokenUsageItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  startedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  answeredAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endedAt?: string;
}
