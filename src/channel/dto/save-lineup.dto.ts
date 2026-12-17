import { Type, Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CONTENT_SLOT_KINDS,
  type ContentSlotKind,
  SOURCE_KINDS,
  type SourceKind,
} from '../../content/types/source.types';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class LineupSourceRefDto {
  @IsIn([...SOURCE_KINDS])
  kind: SourceKind;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  id: string;
}

export class SaveLineupSlotDto {
  @IsIn([...CONTENT_SLOT_KINDS])
  kind: ContentSlotKind;

  @IsInt()
  @Min(1)
  @Max(7200)
  durationSeconds: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  storyCount?: number;

  @Transform(trim)
  @IsOptional()
  @IsString()
  focus?: string | null;

  @IsOptional()
  @IsBoolean()
  allowFieldReporter?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxItemsPerSource?: number | null;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => LineupSourceRefDto)
  sources: LineupSourceRefDto[];
}

export class SaveLineupDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaveLineupSlotDto)
  slots: SaveLineupSlotDto[];
}
