export interface MediaFileItem {
  id: string;
  s3Key: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  mediaType: "image" | "video" | "audio" | "document" | string;
  createdAt: string;
}

export interface MediaListResponse {
  items: MediaFileItem[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}
