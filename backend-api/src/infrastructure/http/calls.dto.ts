import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';

export class DispatchOutboundCallDto {
  @ApiProperty({ example: 'tenant-demo-001' })
  @IsString()
  @MinLength(1)
  tenantId!: string;

  @ApiProperty({ example: 'camp-cobranza-dic' })
  @IsString()
  @MinLength(1)
  campaignId!: string;

  @ApiProperty({ example: 'contact-1001' })
  @IsString()
  @MinLength(1)
  contactId!: string;

  @ApiProperty({
    example: '+573001234567',
    description: 'Número celular colombiano en formato E.164 (+57XXXXXXXXXX)',
  })
  @IsString()
  @MinLength(10)
  destinationE164!: string;

  @ApiPropertyOptional({ enum: ['intent', 'rag'], default: 'intent' })
  @IsOptional()
  @IsIn(['intent', 'rag'])
  agentType?: 'intent' | 'rag';

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxConcurrency?: number;

  @ApiPropertyOptional({ example: 'idem-call-001' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  idempotencyKey?: string;

  @ApiPropertyOptional({
    example: {
      id_obligacion: 'OBL-9981',
      nombre_deudor: 'Carlos Mendoza',
      cedula_ultimos_4: '4321',
      entidad_mandante: 'Banco Demo Colombia',
    },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, string>;
}
