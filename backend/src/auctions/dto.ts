import { IsInt, IsNumber, IsOptional, Min } from 'class-validator';

export class CreateAuctionDto {
  @IsInt()
  @Min(1)
  productId: number;

  @IsNumber()
  @Min(0)
  startPrice: number;

  @IsNumber()
  @Min(0.01)
  incrementStep: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  ceilingPrice?: number;

  @IsInt()
  @Min(5)
  durationSeconds: number;

  @IsInt()
  @Min(0)
  extendTriggerSeconds: number;

  @IsInt()
  @Min(0)
  extendSeconds: number;
}
