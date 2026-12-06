import React, { useState, useEffect, useCallback } from 'react';
import { API_BASE_URL } from '../config';
import { useNotifications } from '../hooks/useNotifications';

/**
 * "Videos".
 *
 * A clip is uploaded from here and shown in the video section of the shop.
 * The file is kept by the backend, which serves it back with range support so
 * the browser can play and seek it.
 */

interface VideosManagementProps {
  authToken: string;
}

interface VideoRow {
  id: number;
  title: string | null;
  mime: string;
  size: number;
  is_active: boolean;
  display_order: number;
  video_url: string;
  poster_url: string | null;
}

/**
 * The biggest clip that can be sent from this panel.
 *
 * The hosting platform stops a request body over about 4.5 MB, so this is
 * 4 MB: the panel has to refuse a bigger file itself, with a clear message,
 * instead of letting the platform answer with a bare 413.
 */
const MAX_VIDEO_BYTES = 4 * 1024 * 1024;
/** The biggest still the backend takes. */
const MAX_POSTER_BYTES = 3 * 1024 * 1024;

/** The kinds of clip the backend takes. */
const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
];

/** Some phones do not know their own movies, so the name decides. */
const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
};

/** The kind of the clip, whether the browser knows it or not. */
const mimeOf = (file: File): string => {
  if (file.type && ALLOWED_VIDEO_TYPES.includes(file.type)) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXTENSION[extension] || 'video/mp4';
};

const formatSize = (bytes: number): string => {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/** Read a file into a data URI, the way the panel sends the worn-outfit photo. */
const readAsDataUri = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('That file could not be read'));
    reader.readAsDataURL(file);
  });

const VideosManagement: React.FC<VideosManagementProps> = ({ authToken }) => {
  const [videos, setVideos] = useState<VideoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>('');

  const [title, setTitle] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [posterFile, setPosterFile] = useState<File | null>(null);

  const { showSuccess, showError } = useNotifications();

  const authHeaders = useCallback(
    () => ({
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    }),
    [authToken]
  );

  const loadVideos = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      const response = await fetch(`${API_BASE_URL}/videos/admin/list`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        throw new Error(errorData?.error || 'Could not load the videos');
      }

      const data = await response.json();
      setVideos(data.videos || []);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not load the videos';
      setError(message);
      showError('Videos', message);
    } finally {
      setLoading(false);
    }
  }, [authToken, showError]);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  const handleUpload = async () => {
    if (!title.trim()) {
      showError('Videos', 'Give the clip a title');
      return;
    }
    if (!videoFile) {
      showError('Videos', 'Choose a video file to upload');
      return;
    }
    if (videoFile.size > MAX_VIDEO_BYTES) {
      showError(
        'Videos',
        'That video is too large (4 MB is the limit here). Send the file to the shop and it will be added.',
      );
      return;
    }
    if (posterFile && posterFile.size > MAX_POSTER_BYTES) {
      showError('Videos', 'That poster is too large (3 MB is the limit)');
      return;
    }

    try {
      setUploading(true);

      // The file goes up as itself — no base64 — so a clip costs only its own
      // weight on the wire. The hosting platform stops a request body over
      // about 4.5 MB, which is why MAX_VIDEO_BYTES is 4 MB: a bigger clip has
      // to be put into the shop by hand, not through this panel.
      const response = await fetch(`${API_BASE_URL}/videos/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': mimeOf(videoFile),
          'X-Video-Title': title.trim(),
        },
        body: videoFile,
      });

      if (response.status === 413) {
        throw new Error(
          'That video is too large to send from here. Send the file to the shop and it will be added.',
        );
      }

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || 'The video could not be uploaded');
      }

      // The still comes after, it is small enough to travel as a data URI.
      if (posterFile) {
        const poster = await readAsDataUri(posterFile);
        await fetch(`${API_BASE_URL}/videos/${data.video.id}`, {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify({ poster }),
        });
      }

      showSuccess('Success', 'The video is uploaded and live in the shop');
      setTitle('');
      setVideoFile(null);
      setPosterFile(null);
      await loadVideos();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'The video could not be uploaded';
      showError('Videos', message);
    } finally {
      setUploading(false);
    }
  };

  const updateVideo = async (id: number, changes: Record<string, unknown>) => {
    try {
      const response = await fetch(`${API_BASE_URL}/videos/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(changes),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        throw new Error(errorData?.error || 'The video could not be updated');
      }

      await loadVideos();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'The video could not be updated';
      showError('Videos', message);
    }
  };

  const deleteVideo = async (id: number) => {
    try {
      const response = await fetch(`${API_BASE_URL}/videos/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        throw new Error(errorData?.error || 'The video could not be removed');
      }

      showSuccess('Success', 'The video is removed');
      await loadVideos();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'The video could not be removed';
      showError('Videos', message);
    }
  };

  /** Move a clip one place up or down in the section. */
  const moveVideo = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= videos.length) return;

    const next = [...videos];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);

    try {
      const response = await fetch(`${API_BASE_URL}/videos/reorder`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          videos: next.map((video, position) => ({
            id: video.id,
            display_order: position,
          })),
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        throw new Error(errorData?.error || 'The order could not be saved');
      }

      await loadVideos();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'The order could not be saved';
      showError('Videos', message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Heading */}
      <div className="flex justify-between items-center compact-spacing">
        <div>
          <h2 className="text-4xl font-bold bg-gradient-to-r from-[var(--color-primary)] to-[var(--color-primary-hover)] bg-clip-text text-transparent mb-2">
            Videos
          </h2>
          <p className="text-gray-600">
            Upload a clip and it shows in the video section of your shop
          </p>
        </div>
        <button
          onClick={loadVideos}
          className="px-6 py-3 bg-gradient-to-r from-[var(--color-primary-light)] to-[var(--color-primary)] text-white font-semibold rounded-xl hover:from-[var(--color-primary)] hover:to-[var(--color-primary-hover)] shadow-lg hover:shadow-xl transition-all duration-200 flex items-center"
        >
          <i className="fas fa-refresh mr-2"></i>Refresh
        </button>
      </div>

      {/* Upload */}
      <div className="modern-card p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-1">
          <i className="fas fa-cloud-arrow-up mr-2 text-[var(--color-primary)]"></i>
          Upload a video
        </h3>
        <p className="text-sm text-gray-500 mb-5">
          MP4, WebM, MOV or OGG, up to 4 MB. A poster image is optional — it is
          the still shown before the clip is played. A bigger clip can be sent to
          the shop and it will be added for you.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="The name of the video"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Poster image (optional)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setPosterFile(e.target.files?.[0] || null)}
                className="w-full text-sm text-gray-600 file:mr-4 file:rounded-xl file:border-0 file:bg-gray-200 file:px-5 file:py-2.5 file:text-gray-700 file:font-semibold hover:file:bg-gray-300"
              />
              {posterFile && (
                <p className="text-xs text-gray-500 mt-2">
                  {posterFile.name} — {formatSize(posterFile.size)}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Video file
              </label>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.m4v,.webm,.mov,.ogv,.ogg"
                onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                className="w-full text-sm text-gray-600 file:mr-4 file:rounded-xl file:border-0 file:bg-[var(--color-primary)] file:px-5 file:py-2.5 file:text-white file:font-semibold hover:file:bg-[var(--color-primary-hover)]"
              />
              {videoFile && (
                <p className="text-xs text-gray-500 mt-2">
                  {videoFile.name} — {formatSize(videoFile.size)}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            onClick={handleUpload}
            disabled={uploading}
            className="px-6 py-3 bg-gradient-to-r from-[var(--color-primary-light)] to-[var(--color-primary)] text-white font-semibold rounded-xl hover:from-[var(--color-primary)] hover:to-[var(--color-primary-hover)] shadow-lg hover:shadow-xl transition-all duration-200 disabled:opacity-60 disabled:cursor-not-allowed flex items-center"
          >
            {uploading ? (
              <>
                <i className="fas fa-spinner fa-spin mr-2"></i>Uploading…
              </>
            ) : (
              <>
                <i className="fas fa-upload mr-2"></i>Upload video
              </>
            )}
          </button>
        </div>
      </div>

      {/* The clips */}
      <div className="modern-card overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">
            <i className="fas fa-film mr-2 text-[var(--color-primary)]"></i>
            Your videos
          </h3>
          <span className="text-sm text-gray-500">{videos.length} total</span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-gray-500">
            <i className="fas fa-spinner fa-spin text-2xl mb-3"></i>
            <p>Loading your videos…</p>
          </div>
        ) : error ? (
          <div className="p-10 text-center text-red-600">
            <i className="fas fa-exclamation-circle text-2xl mb-3"></i>
            <p>{error}</p>
          </div>
        ) : videos.length === 0 ? (
          <div className="p-10 text-center text-gray-500">
            <i className="fas fa-video text-3xl mb-3 text-gray-300"></i>
            <p>No videos yet. Upload the first clip above.</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {videos.map((video, index) => (
              <div
                key={video.id}
                className="p-4 flex flex-col md:flex-row md:items-center gap-4 hover:bg-gray-50 transition-colors"
              >
                {/* The still */}
                <div className="w-full md:w-40 h-24 rounded-lg overflow-hidden bg-gray-100 flex-shrink-0 relative">
                  {video.poster_url ? (
                    <img
                      src={video.poster_url}
                      alt={video.title || 'Video'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-300">
                      <i className="fas fa-video text-2xl"></i>
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center">
                      <i className="fas fa-play text-xs"></i>
                    </span>
                  </div>
                </div>

                {/* The details */}
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold text-gray-900 truncate">
                    {video.title || 'Video'}
                  </h4>
                  <p className="text-xs text-gray-400 mt-1">
                    {formatSize(video.size)} · {video.mime}
                  </p>
                </div>

                {/* The actions */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                      video.is_active
                        ? 'bg-green-100 text-green-700'
                        : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {video.is_active ? 'Live' : 'Hidden'}
                  </span>

                  <button
                    onClick={() =>
                      updateVideo(video.id, { is_active: !video.is_active })
                    }
                    title={video.is_active ? 'Hide from the shop' : 'Show in the shop'}
                    className="w-9 h-9 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 transition-colors"
                  >
                    <i className={`fas ${video.is_active ? 'fa-eye' : 'fa-eye-slash'}`}></i>
                  </button>

                  <button
                    onClick={() => moveVideo(index, -1)}
                    disabled={index === 0}
                    title="Move up"
                    className="w-9 h-9 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <i className="fas fa-arrow-up"></i>
                  </button>

                  <button
                    onClick={() => moveVideo(index, 1)}
                    disabled={index === videos.length - 1}
                    title="Move down"
                    className="w-9 h-9 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <i className="fas fa-arrow-down"></i>
                  </button>

                  <a
                    href={video.video_url}
                    target="_blank"
                    rel="noreferrer"
                    title="Open the clip"
                    className="w-9 h-9 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 transition-colors flex items-center justify-center"
                  >
                    <i className="fas fa-external-link-alt"></i>
                  </a>

                  <button
                    onClick={() => deleteVideo(video.id)}
                    title="Remove"
                    className="w-9 h-9 rounded-lg border border-red-200 text-red-500 hover:bg-red-50 transition-colors"
                  >
                    <i className="fas fa-trash"></i>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default VideosManagement;
