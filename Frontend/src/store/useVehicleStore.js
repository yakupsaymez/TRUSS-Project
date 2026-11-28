const noop = { reset: () => {} };
const useVehicleStore = Object.assign(() => noop, { getState: () => noop });
export default useVehicleStore;
