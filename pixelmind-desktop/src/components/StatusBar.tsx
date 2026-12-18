import { Bell, Copy, ExternalLink, FolderOpen, GitBranch, Radio, WifiOff } from 'lucide-react'
import type { ProjectRecord, ProjectStat, RunState } from '@shared/types'

interface StatusBarProps {
  project: ProjectRecord | null
  run: RunState | null
  stats: ProjectStat | null
  branch: string | null
  version: string
  isDesktop: boolean
  unreadNotifications?: number
  onToggleNotifications?: () => void
  onRevealProject?: () => void
  onOpenVersions?: () => void
  onOpenFiles?: () => void
  onOpenUrl?: (url: string) => void
  onCopyUrl?: (url: string) => void
}

const StatusBar = ({
  project,
  run,
  stats,
  branch,
  version,
  isDesktop,
  unreadNotifications = 0,
  onToggleNotifications,
  onRevealProject,
  onOpenVersions,
  onOpenFiles,
  onOpenUrl,
  onCopyUrl,
}: StatusBarProps) => {
  const running = run?.status === 'running' || run?.status === 'starting'

  return (
    <footer className="pm-status">
      {project && onRevealProject ? (
        <button
          type="button"
          className="pm-status__item pm-status__btn"
          data-testid="status-project-btn"
          onClick={onRevealProject}
          title={`Mở thư mục dự án trong File Explorer\n${project.path}`}
        >
          <FolderOpen size={11} />
          <span>{project.name}</span>
        </button>
      ) : (
        <span className="pm-status__item">
          <FolderOpen size={11} />
          {project ? project.name : 'Chưa mở dự án'}
        </span>
      )}

      {project && (
        <>
          <span className="pm-status__item">·</span>
          <span className="pm-status__item">{project.framework}</span>
          {branch &&
            (onOpenVersions ? (
              <button
                type="button"
                className="pm-status__item pm-status__btn"
                data-testid="status-branch-btn"
                onClick={onOpenVersions}
                title={`Nhánh Git: ${branch} — nhấp để mở Lịch sử phiên bản & Git`}
              >
                <GitBranch size={11} />
                <span>{branch}</span>
              </button>
            ) : (
              <span className="pm-status__item">
                <GitBranch size={11} /> {branch}
              </span>
            ))}
          {stats &&
            (onOpenFiles ? (
              <button
                type="button"
                className="pm-status__item pm-status__btn"
                data-testid="status-stats-btn"
                onClick={onOpenFiles}
                title="Nhấp để mở Cây tệp mã nguồn"
              >
                {stats.files} tệp · {stats.folders} thư mục
              </button>
            ) : (
              <span className="pm-status__item">
                {stats.files} tệp · {stats.folders} thư mục
              </span>
            ))}
        </>
      )}

      <span className="pm-status__grow" />

      {onToggleNotifications && (
        <button
          type="button"
          className={`pm-status__item pm-status__btn ${unreadNotifications > 0 ? 'has-unread' : ''}`}
          onClick={onToggleNotifications}
          title={
            unreadNotifications > 0
              ? `${unreadNotifications} thông báo mới chưa đọc. Nhấp để xem lịch sử.`
              : 'Xem lịch sử thông báo'
          }
        >
          <Bell size={11} />
          <span>Thông báo</span>
          {unreadNotifications > 0 && (
            <span className="pm-status__unread-badge">{unreadNotifications}</span>
          )}
        </button>
      )}

      {running && run?.url ? (
        <span className="pm-status__url-group">
          <button
            type="button"
            className="pm-status__item pm-status__btn"
            data-testid="status-url-btn"
            onClick={() => onOpenUrl?.(run.url!)}
            title={`Mở ${run.url} trong trình duyệt ngoài`}
          >
            <Radio size={11} style={{ color: 'var(--ok)' }} />
            <span>Đang chạy</span>
            <span className="pm-mono">· {run.url}</span>
            <ExternalLink size={10} style={{ opacity: 0.7 }} />
          </button>
          {onCopyUrl && (
            <button
              type="button"
              className="pm-status__item pm-status__btn pm-status__copy-btn"
              data-testid="status-copy-url-btn"
              onClick={() => onCopyUrl(run.url!)}
              title={`Sao chép ${run.url}`}
              aria-label="Sao chép URL máy chủ"
            >
              <Copy size={10} />
            </button>
          )}
        </span>
      ) : (
        <span className="pm-status__item">
          {running ? (
            <>
              <Radio size={11} style={{ color: 'var(--ok)' }} />
              Đang khởi động…
            </>
          ) : (
            <>Sẵn sàng</>
          )}
        </span>
      )}

      <span className="pm-status__item">v{version}</span>
      <span className={`pm-status__badge ${isDesktop ? '' : 'mock'}`}>
        {isDesktop ? (
          'Desktop'
        ) : (
          <>
            <WifiOff size={9} style={{ marginRight: 3, verticalAlign: -1 }} />
            Xem trước
          </>
        )}
      </span>
    </footer>
  )
}

export default StatusBar
