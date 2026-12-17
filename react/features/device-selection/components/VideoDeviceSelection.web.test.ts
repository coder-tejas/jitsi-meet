import i18next from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type IProps, VideoDeviceSelection } from './VideoDeviceSelection.web';

const mocks = vi.hoisted(() => ({ createLocalTrack: vi.fn() }));

vi.mock('react-redux', () => ({ connect: () => (component: unknown) => component }));
vi.mock('tss-react/mui', () => ({
    withStyles: Object.assign((component: unknown) => component, { getClasses: vi.fn() })
}));
vi.mock('../../base/devices/actions.web', () => ({ getAvailableDevices: vi.fn() }));
vi.mock('../../base/i18n/functions', () => ({ translate: (component: unknown) => component }));
vi.mock('../../base/lib-jitsi-meet/functions.web', () => ({ createLocalTrack: mocks.createLocalTrack }));
vi.mock('../../base/ui/components/web/Checkbox', () => ({ default: vi.fn() }));
vi.mock('../../base/ui/components/web/Select', () => ({ default: vi.fn() }));
vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));
vi.mock('./DeviceSelector.web', () => ({ default: vi.fn() }));
vi.mock('./VideoInputPreview', () => ({ default: vi.fn() }));

describe('VideoDeviceSelection preview', () => {
    let pending: Map<string, (track: object | null) => void>;
    let instance: VideoDeviceSelection;

    beforeEach(async () => {
        const i18n = i18next.createInstance();

        await i18n.init({ lng: 'en' });
        pending = new Map();
        mocks.createLocalTrack.mockReset();
        mocks.createLocalTrack.mockImplementation((_type: string, deviceId: string) =>
            new Promise(resolve => pending.set(deviceId, resolve)));
        const props: IProps = {
            availableDevices: { videoInput: [] },
            currentFramerate: '30',
            desktopShareFramerates: [],
            disableDesktopShareSettings: false,
            disableDeviceChange: false,
            disableLocalVideoFlip: false,
            disableVideoInputSelect: false,
            dispatch: vi.fn(),
            hasVideoPermission: true,
            hideAdditionalSettings: false,
            hideVideoInputPreview: false,
            i18n,
            localFlipX: false,
            onTabStateChange: vi.fn(),
            selectedVideoInputId: '',
            t: i18n.t.bind(i18n),
            tabId: 0,
            tReady: true
        };

        instance = new VideoDeviceSelection(props);
        instance._unMounted = false;
        vi.spyOn(instance, 'setState').mockImplementation(update => {
            if (typeof update === 'object' && update !== null) {
                Object.assign(instance.state, update);
            }
        });
    });

    it('keeps the latest preview and disposes an older track that arrives later', async () => {
        const oldTrack = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'old' };
        const newTrack = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'new' };
        const oldRequest = instance._createVideoInputTrack('old');
        const newRequest = instance._createVideoInputTrack('new');

        await vi.waitFor(() => expect(pending.size).toBe(2));
        pending.get('new')!(newTrack);
        await newRequest;
        pending.get('old')!(oldTrack);
        await oldRequest;

        expect(instance.state.previewVideoTrack).toBe(newTrack);
        expect(oldTrack.dispose).toHaveBeenCalledOnce();
        expect(newTrack.dispose).not.toHaveBeenCalled();
        await instance._disposeVideoInputPreview();
        expect(newTrack.dispose).toHaveBeenCalledOnce();
    });

    it('does not overwrite a newer preview with an older request failure', async () => {
        const newTrack = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'new' };
        const oldRequest = instance._createVideoInputTrack('old');
        const newRequest = instance._createVideoInputTrack('new');

        await vi.waitFor(() => expect(pending.size).toBe(2));
        pending.get('new')!(newTrack);
        await newRequest;
        pending.get('old')!(null);
        await oldRequest;

        expect(instance.state.previewVideoTrack).toBe(newTrack);
        expect(instance.state.previewVideoTrackError).toBeNull();
    });

    it('shows an error for the latest failed request and clears it on success', async () => {
        const failedRequest = instance._createVideoInputTrack('failed');

        await vi.waitFor(() => expect(pending.has('failed')).toBe(true));
        pending.get('failed')!(null);
        await failedRequest;
        expect(instance.state.previewVideoTrackError).toBe('deviceSelection.previewUnavailable');

        const track = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'working' };
        const successfulRequest = instance._createVideoInputTrack('working');

        await vi.waitFor(() => expect(pending.has('working')).toBe(true));
        pending.get('working')!(track);
        await successfulRequest;
        expect(instance.state.previewVideoTrack).toBe(track);
        expect(instance.state.previewVideoTrackError).toBeNull();
    });

    it('replaces and disposes the preview during ordinary selection and unmount', async () => {
        const firstTrack = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'first' };
        const secondTrack = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'second' };

        Object.assign(instance.props, { selectedVideoInputId: 'first' });
        instance.componentDidMount();
        await vi.waitFor(() => expect(pending.has('first')).toBe(true));
        pending.get('first')!(firstTrack);
        await vi.waitFor(() => expect(instance.state.previewVideoTrack).toBe(firstTrack));

        const prevProps = { ...instance.props };

        Object.assign(instance.props, { selectedVideoInputId: 'second' });
        instance.componentDidUpdate(prevProps);
        await vi.waitFor(() => expect(pending.has('second')).toBe(true));
        expect(firstTrack.dispose).toHaveBeenCalledOnce();
        pending.get('second')!(secondTrack);
        await vi.waitFor(() => expect(instance.state.previewVideoTrack).toBe(secondTrack));

        instance.componentWillUnmount();
        await vi.waitFor(() => expect(secondTrack.dispose).toHaveBeenCalledOnce());
    });

    it('disposes a pending result after unmount without updating the preview', async () => {
        const track = { dispose: vi.fn().mockResolvedValue(undefined), getDeviceId: () => 'camera' };
        const request = instance._createVideoInputTrack('camera');

        await vi.waitFor(() => expect(pending.has('camera')).toBe(true));
        instance.componentWillUnmount();
        pending.get('camera')!(track);
        await request;

        expect(track.dispose).toHaveBeenCalledOnce();
        expect(instance.setState).not.toHaveBeenCalled();
    });

    it('does not request a preview when previews are hidden', () => {
        Object.assign(instance.props, { hideVideoInputPreview: true });

        expect(instance._createVideoInputTrack('camera')).toBeUndefined();
        expect(mocks.createLocalTrack).not.toHaveBeenCalled();
    });
});
