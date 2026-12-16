import { IsIn } from 'class-validator';
import { COMMENT_SORTS, type CommentSort } from '../types/subreddit.types';

export class UpdateSubredditDto {
  @IsIn(COMMENT_SORTS)
  commentSort: CommentSort;
}
