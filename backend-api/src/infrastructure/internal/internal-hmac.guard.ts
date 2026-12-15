import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import {
  INTERNAL_SIGNATURE_HEADERS,
  verifyInternalSignature,
} from '../../domain/security/hmac-signature';
import { EnvConfig } from '../config/env.schema';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

@Injectable()
export class InternalHmacGuard implements CanActivate {
  private readonly secret: string;

  constructor(config: ConfigService<EnvConfig, true>) {
    this.secret = config.get('INTERNAL_SERVICE_SECRET', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const timestampHeader = req.headers[INTERNAL_SIGNATURE_HEADERS.TIMESTAMP];
    const signatureHeader = req.headers[INTERNAL_SIGNATURE_HEADERS.SIGNATURE];

    const rawBody = req.rawBody
      ? req.rawBody.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : req.body
          ? JSON.stringify(req.body)
          : '';

    const verification = verifyInternalSignature({
      rawBody,
      timestampHeader:
        typeof timestampHeader === 'string' ? timestampHeader : undefined,
      signatureHeader:
        typeof signatureHeader === 'string' ? signatureHeader : undefined,
      secret: this.secret,
    });

    if (!verification.valid) {
      throw new UnauthorizedException(
        `Invalid internal HMAC signature (${verification.reason ?? 'unknown'})`,
      );
    }

    return true;
  }
}
