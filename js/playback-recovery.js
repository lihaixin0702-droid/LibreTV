class PlaybackRecovery {
    constructor(video, options) {
        this.video = video;
        this.options = options;
        this.maxRetries = options.maxRetries ?? 3;
        this.stallTimeout = options.stallTimeout ?? 12000;
        this.attempts = 0;
        this.position = 0;
        this.recoveryPosition = 0;
        this.pendingPosition = null;
        this.retryTimer = null;
        this.watchdog = null;
        this.disposed = false;
        this.exhausted = false;
        this.recovering = false;
        this.wantsPlay = true;
        this.listeners = [];

        this.listen(video, 'error', () => this.recover());
        this.listen(video, 'waiting', () => this.armWatchdog());
        this.listen(video, 'stalled', () => this.armWatchdog());
        this.listen(video, 'play', () => {
            this.wantsPlay = true;
            this.armWatchdog();
        });
        this.listen(video, 'playing', () => {
            this.recovering = false;
            this.clearTimers();
            this.options.onRecovered();
            this.armWatchdog();
        });
        this.listen(video, 'timeupdate', () => {
            if (this.recovering && this.pendingPosition !== null) return;
            if (video.currentTime === this.position) return;
            this.position = video.currentTime;
            if (!video.paused && !video.ended) {
                if (this.position > this.recoveryPosition + 10) this.attempts = 0;
                this.options.onRecovered();
                this.armWatchdog();
            }
        });
        this.listen(video, 'seeking', () => {
            if (!this.recovering) this.position = video.currentTime;
        });
        this.listen(video, 'pause', () => {
            if (!video.error && video.readyState >= 2 && document.visibilityState !== 'hidden') {
                this.wantsPlay = false;
                this.clearTimers();
            }
        });
        this.listen(video, 'ended', () => {
            this.wantsPlay = false;
            this.clearTimers();
        });
        this.listen(video, 'loadedmetadata', () => {
            if (this.pendingPosition !== null) {
                const duration = video.duration;
                const position = Number.isFinite(duration)
                    ? Math.min(this.pendingPosition, Math.max(0, duration - 0.5))
                    : this.pendingPosition;
                try {
                    video.currentTime = position;
                    this.pendingPosition = null;
                } catch (error) {
                    console.warn('等待媒体就绪后恢复播放位置:', error);
                }
            }
            this.play();
        });
        this.listen(window, 'offline', () => {
            this.clearTimers();
            if (this.wantsPlay) this.options.onLoading('网络已断开，恢复连接后将自动重试');
        });
        this.listen(window, 'online', () => {
            if (this.wantsPlay) this.recover();
        });
        this.listen(document, 'visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                this.clearTimers();
            } else if (this.wantsPlay && !this.exhausted) {
                if (video.error || video.readyState < 3) this.recover();
                else {
                    this.play();
                    this.armWatchdog();
                }
            }
        });
        this.armWatchdog();
    }

    listen(target, event, listener) {
        target.addEventListener(event, listener);
        this.listeners.push(() => target.removeEventListener(event, listener));
    }

    clearTimers() {
        clearTimeout(this.retryTimer);
        clearTimeout(this.watchdog);
        this.retryTimer = null;
        this.watchdog = null;
    }

    armWatchdog() {
        clearTimeout(this.watchdog);
        this.watchdog = null;
        if (this.disposed || this.exhausted || !this.wantsPlay || this.video.ended ||
            this.retryTimer !== null || document.visibilityState === 'hidden' || navigator.onLine === false) return;
        this.watchdog = setTimeout(() => {
            this.watchdog = null;
            this.recover();
        }, this.stallTimeout);
    }

    play() {
        if (this.disposed || this.exhausted || !this.wantsPlay) return;
        try {
            const promise = this.video.play();
            if (promise) promise.catch(error => this.handlePlayError(error));
        } catch (error) {
            this.handlePlayError(error);
        }
    }

    handlePlayError(error) {
        if (this.disposed || error.name === 'AbortError') return;
        if (error.name === 'NotAllowedError') {
            this.wantsPlay = false;
            this.recovering = false;
            this.clearTimers();
            this.options.onPlayBlocked();
        } else {
            this.recover();
        }
    }

    recover() {
        if (this.disposed || this.exhausted || !this.wantsPlay || this.video.ended || this.retryTimer !== null) return;
        this.clearTimers();
        if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
        if (this.attempts >= this.maxRetries) {
            this.exhausted = true;
            this.recovering = false;
            this.options.onFailure('自动重试后仍无法播放，请更换视频源或点按重新加载');
            return;
        }
        this.position = Math.max(this.position, this.video.currentTime || 0);
        this.recoveryPosition = this.position;
        this.pendingPosition = this.position;
        this.recovering = true;
        this.options.onLoading(`连接中断，正在自动重试（${this.attempts + 1}/${this.maxRetries}）...`);
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (this.disposed) return;
            this.attempts++;
            try {
                this.options.reload(this.position);
                this.armWatchdog();
            } catch (error) {
                console.warn('重新加载视频失败:', error);
                this.recover();
            }
        }, Math.min(1000 * 2 ** this.attempts, 5000));
    }

    retry() {
        if (this.disposed) return;
        this.clearTimers();
        this.exhausted = false;
        this.attempts = 0;
        this.wantsPlay = true;
        this.recover();
    }

    destroy() {
        this.disposed = true;
        this.clearTimers();
        this.listeners.forEach(remove => remove());
        this.listeners = [];
    }
}

window.PlaybackRecovery = PlaybackRecovery;
