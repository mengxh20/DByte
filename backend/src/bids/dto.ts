import { IsInt, IsNumber, IsString, Min, MinLength } from 'class-validator';

export class PlaceBidDto {
  @IsInt()
  @Min(1)
  auctionId: number;

  @IsInt()
  @Min(1)
  userId: number;

  @IsNumber()
  @Min(0)
  bidAmount: number;

  @IsString()
  @MinLength(6)
  requestId: string;
}

export const BID_CODE = {
  ACCEPTED: 0,
  DUPLICATE: 1,
  NOT_RUNNING: 2,
  INSUFFICIENT: 3,
  ENDED: 4,
} as const;

export function bidReason(code: number): string {
  switch (code) {
    case BID_CODE.ACCEPTED:
      return 'accepted';
    case BID_CODE.DUPLICATE:
      return 'duplicate_request';
    case BID_CODE.NOT_RUNNING:
      return 'auction_not_running';
    case BID_CODE.INSUFFICIENT:
      return 'bid_too_low';
    case BID_CODE.ENDED:
      return 'auction_already_ended';
    default:
      return 'unknown';
  }
}
