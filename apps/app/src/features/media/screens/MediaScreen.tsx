import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ScreenHeader } from "@/src/components/layout";
import { EmptyState, ErrorBanner } from "@/src/components/ui";
import { useAuth } from "@/src/features/auth";
import { useWaChatTheme } from "@/src/theme/palette";
import { formatFileSize, formatRelativeTime } from "@/src/utils/format";
import { mediaApi } from "../services/media.service";
import type { MediaFileItem } from "../types/media.types";

export function MediaScreen() {
  const { colors } = useWaChatTheme();
  const { user } = useAuth();
  const userId = user?.id;

  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<MediaFileItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [previewItem, setPreviewItem] = useState<{
    item: MediaFileItem;
    url: string;
  } | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const fetchMedia = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await mediaApi.getMedia(
        { type: typeFilter, search: search.trim() || undefined },
        userId
      );
      const loadedItems = res.items || [];
      setItems(loadedItems);
      setTotalCount(res.pagination?.totalCount || 0);
      setError(null);

      const imageIds = loadedItems
        .filter((i) => i.mediaType === "image" && i.id)
        .map((i) => i.id);
      if (imageIds.length > 0) {
        mediaApi
          .getPresignedMediaUrls(imageIds, userId)
          .then((urlRes) => {
            if (urlRes.urls) {
              setThumbUrls((prev) => ({ ...prev, ...urlRes.urls }));
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load media library");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId, typeFilter, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchMedia();
    }, 200);
    return () => clearTimeout(t);
  }, [fetchMedia]);

  const handleOpenMedia = async (item: MediaFileItem) => {
    const cachedUrl = item.id ? thumbUrls[item.id] : undefined;
    if (cachedUrl) {
      setImageError(null);
      setImageLoading(item.mediaType === "image");
      setPreviewItem({ item, url: cachedUrl });
      return;
    }

    setOpeningId(item.id);
    try {
      let url: string | undefined;
      if (item.id) {
        const res = await mediaApi.getPresignedMediaUrls([item.id], userId);
        url = res.urls?.[item.id] || Object.values(res.urls || {})[0];
      }
      if (!url) {
        const fallback = item as { url?: string; s3Url?: string };
        url = fallback.url || fallback.s3Url;
      }
      if (!url) {
        setError("Could not generate a presigned URL for this asset.");
        return;
      }
      if (item.id) {
        setThumbUrls((prev) => ({ ...prev, [item.id]: url! }));
      }
      setImageError(null);
      setImageLoading(item.mediaType === "image");
      setPreviewItem({ item, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load media");
    } finally {
      setOpeningId(null);
    }
  };

  const getMediaIcon = (mediaType: string): keyof typeof Ionicons.glyphMap => {
    if (mediaType === "image") return "image-outline";
    if (mediaType === "video") return "videocam-outline";
    if (mediaType === "audio") return "musical-notes-outline";
    return "document-outline";
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <ScreenHeader
        title="Media Library"
        subtitle={`${totalCount} S3 assets • 60m ephemeral presigned links`}
        right={
          <Pressable
            onPress={() => {
              setRefreshing(true);
              void fetchMedia();
            }}
            style={[
              styles.refreshBtn,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <Ionicons name="refresh" size={18} color={colors.textPrimary} />
          </Pressable>
        }
      />

      <View style={styles.filterRow}>
        {["all", "image", "video", "audio", "document"].map((type) => {
          const active = typeFilter === type;
          return (
            <Pressable
              key={type}
              onPress={() => setTypeFilter(type)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.sage : colors.card,
                  borderColor: active ? colors.sage : colors.borderHairline,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? "#FAF8F5" : colors.textSecondary,
                  fontSize: 11.5,
                  fontWeight: "600",
                  textTransform: "capitalize",
                }}
              >
                {type}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View
        style={[
          styles.searchBar,
          { backgroundColor: colors.card, borderColor: colors.borderHairline },
        ]}
      >
        <Ionicons name="search-outline" size={17} color={colors.textMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search media filenames..."
          placeholderTextColor={colors.textMuted}
          style={[styles.searchInput, { color: colors.textPrimary }]}
        />
      </View>

      {error ? <ErrorBanner message={error} /> : null}

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={colors.sage} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={
            items.length === 0 ? { flexGrow: 1 } : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchMedia();
              }}
              tintColor={colors.sage}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="images-outline"
              title="No media files yet"
              subtitle="Uploaded images, documents, audio, and videos from WaChat S3 storage appear here."
            />
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => void handleOpenMedia(item)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: pressed ? colors.subtle : colors.card,
                  borderColor: colors.borderHairline,
                },
              ]}
            >
              <View
                style={[
                  styles.mediaIconBox,
                  { backgroundColor: colors.tint, borderColor: colors.borderAccent },
                ]}
              >
                {item.mediaType === "image" && thumbUrls[item.id] ? (
                  <Image
                    source={{ uri: thumbUrls[item.id] }}
                    style={styles.mediaThumb}
                    resizeMode="cover"
                  />
                ) : (
                  <Ionicons
                    name={getMediaIcon(item.mediaType)}
                    size={20}
                    color={colors.deep}
                  />
                )}
              </View>

              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={1}
                  style={[styles.fileName, { color: colors.textPrimary }]}
                >
                  {item.fileName}
                </Text>
                <Text style={[styles.fileMeta, { color: colors.textMuted }]}>
                  {item.mediaType.toUpperCase()} • {formatFileSize(item.fileSize)} •{" "}
                  {formatRelativeTime(item.createdAt)}
                </Text>
              </View>

              {openingId === item.id ? (
                <ActivityIndicator size="small" color={colors.sage} />
              ) : (
                <Ionicons
                  name="eye-outline"
                  size={18}
                  color={colors.sage}
                />
              )}
            </Pressable>
          )}
        />
      )}

      <Modal
        visible={!!previewItem}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.borderHairline },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text
                numberOfLines={1}
                style={[styles.modalTitle, { color: colors.textPrimary }]}
              >
                {previewItem?.item.fileName}
              </Text>
              <Pressable onPress={() => setPreviewItem(null)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            {previewItem?.item.mediaType === "image" ? (
              <View style={styles.previewImageWrap}>
                {imageLoading ? (
                  <ActivityIndicator
                    size="large"
                    color={colors.sage}
                    style={styles.previewLoader}
                  />
                ) : null}
                {imageError ? (
                  <View style={styles.nonImagePreview}>
                    <Ionicons name="alert-circle-outline" size={36} color={colors.error} />
                    <Text style={{ color: colors.error, fontSize: 13, marginTop: 8, textAlign: "center" }}>
                      {imageError}
                    </Text>
                  </View>
                ) : (
                  <Image
                    source={{ uri: previewItem.url }}
                    style={styles.previewImage}
                    resizeMode="contain"
                    onLoadStart={() => setImageLoading(true)}
                    onLoadEnd={() => setImageLoading(false)}
                    onError={(e) => {
                      setImageLoading(false);
                      setImageError(
                        e.nativeEvent?.error || "Failed to load image from S3."
                      );
                    }}
                  />
                )}
              </View>
            ) : (
              <View style={styles.nonImagePreview}>
                <Ionicons
                  name={getMediaIcon(previewItem?.item.mediaType || "document")}
                  size={44}
                  color={colors.sage}
                />
                <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 10 }}>
                  In-app preview is only available for images.
                </Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 13,
    borderWidth: 1,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  listContent: { paddingHorizontal: 16, paddingBottom: 20, gap: 9 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  mediaIconBox: {
    width: 44,
    height: 44,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  mediaThumb: {
    width: "100%",
    height: "100%",
  },
  fileName: { fontSize: 14.5, fontWeight: "600" },
  fileMeta: { fontSize: 11.5, marginTop: 3 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 480,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  modalTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  previewImageWrap: {
    width: "100%",
    height: 360,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.04)",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  previewLoader: {
    position: "absolute",
    zIndex: 1,
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  nonImagePreview: {
    height: 180,
    alignItems: "center",
    justifyContent: "center",
  },
});
