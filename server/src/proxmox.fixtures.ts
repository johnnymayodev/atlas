// Proxmox VE 9 API responses in the shape the API sends them (what it wraps in
// {"data": ...}). The values are made up.

function lxc(vmid: number, name: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    cpu: 0,
    cpus: 1,
    disk: 1610612736,
    diskread: 632119296,
    diskwrite: 7184621568,
    maxdisk: 8589934592,
    maxmem: 536870912,
    maxswap: 536870912,
    mem: 134217728,
    name,
    netin: 422979092,
    netout: 4788614,
    pid: 1000 + vmid,
    pressurecpufull: "0.00",
    pressurecpusome: "0.00",
    pressureiofull: "0.00",
    pressureiosome: "0.00",
    pressurememoryfull: "0.00",
    pressurememorysome: "0.00",
    status: "running",
    swap: 0,
    type: "lxc",
    uptime: 864000,
    vmid,
    ...over,
  };
}

/** GET /nodes/pve/lxc. Proxmox doesn't sort the list. */
export const LXC_LIST: Record<string, unknown>[] = [
  lxc(210, "backup"),
  lxc(202, "files", { cpus: 4, maxmem: 8589934592, mem: 1765421056 }),
  lxc(207, "gitea"),
  lxc(201, "grafana"),
];

/** GET /nodes/pve/lxc/207/status/current. */
export const STATUS_207: Record<string, unknown> = lxc(207, "gitea", { ha: { managed: 0 } });

/** A stopped CT in the list: no pid, no pressure values. */
export const STOPPED_CT: Record<string, unknown> = {
  cpu: 0,
  cpus: 2,
  disk: 0,
  diskread: 0,
  diskwrite: 0,
  maxdisk: 8589934592,
  maxmem: 2147483648,
  maxswap: 536870912,
  mem: 0,
  name: "atlas",
  netin: 0,
  netout: 0,
  status: "stopped",
  swap: 0,
  type: "lxc",
  uptime: 0,
  vmid: 211,
};

/** GET /nodes/pve/tasks/<upid>/status, finished. */
export const TASK_DONE: Record<string, unknown> = {
  exitstatus: "OK",
  id: "210",
  node: "pve",
  pid: 4660,
  pstart: 174245704,
  starttime: 1797724034,
  status: "stopped",
  type: "vzstart",
  upid: "UPID:pve:00001234:0A62C748:6B271782:vzstart:210:root@pam:",
  user: "root@pam",
};

/** The same task while running: no exitstatus yet. */
export const TASK_RUNNING: Record<string, unknown> = { ...TASK_DONE, exitstatus: undefined, status: "running" };

/** A failed task: Proxmox puts the error text in exitstatus. */
export const TASK_FAILED: Record<string, unknown> = {
  ...TASK_DONE,
  exitstatus: "startup for container '210' failed",
};

/** GET /nodes/pve/status. */
export const NODE_STATUS: Record<string, unknown> = {
  "boot-info": { mode: "efi", secureboot: 0 },
  cpu: 0,
  cpuinfo: {
    cores: 4,
    cpus: 8,
    family: "6",
    flags: "…",
    hvm: "1",
    mhz: "3000.000",
    model: "Example CPU @ 3.00GHz",
    sockets: 1,
    user_hz: 100,
    vendor: "GenuineIntel",
  },
  idle: 0,
  ksm: { shared: 0 },
  loadavg: ["0.26", "0.28", "0.26"],
  memory: { available: 25769803776, free: 17179869184, total: 34359738368, used: 8589934592 },
  pveversion: "pve-manager/9.2.0/0123456789abcdef",
  rootfs: { avail: 85899345920, free: 90194313216, total: 107374182400, used: 17179869184 },
  swap: { free: 8589934592, total: 8589934592, used: 0 },
  uptime: 864000,
  wait: 0,
};

/** GET /nodes/pve/storage/local-lvm/status. */
export const STORAGE_STATUS: Record<string, unknown> = {
  active: 1,
  avail: 322122547200,
  content: "rootdir,images",
  enabled: 1,
  shared: 0,
  total: 429496729600,
  type: "lvmthin",
  used: 107374182400,
};

/** GET /nodes/pve/qemu. `disk` is always 0: Proxmox can't look into a VM. */
export const QEMU_LIST: Record<string, unknown>[] = [
  { vmid: 302, name: "windows", status: "stopped", cpus: 4, cpu: 0, mem: 0, maxmem: 8589934592, disk: 0, maxdisk: 274877906944, uptime: 0 },
  { vmid: 399, name: "debian-template", status: "stopped", template: 1, cpus: 1, disk: 0, maxdisk: 3221225472, maxmem: 1073741824, uptime: 0 },
  { vmid: 301, name: "nas", status: "running", pid: 1301, cpus: 2, cpu: 0.02, mem: 2147483648, maxmem: 4294967296, disk: 0, maxdisk: 34359738368, uptime: 864000 },
];

/** GET /nodes/pve/qemu/301/agent/get-fsinfo: root, EFI, a data disk mounted twice, a snap, a CD, and one without sizes. */
export const FSINFO: Record<string, unknown> = {
  result: [
    { name: "sda1", mountpoint: "/", type: "ext4", "used-bytes": 8589934592, "total-bytes": 32212254720, disk: [] },
    { name: "sda15", mountpoint: "/boot/efi", type: "vfat", "used-bytes": 6291456, "total-bytes": 130023424, disk: [] },
    { name: "sdb1", mountpoint: "/var/lib/data", type: "btrfs", "used-bytes": 95, "total-bytes": 100, disk: [] },
    { name: "sdb1", mountpoint: "/srv", type: "btrfs", "used-bytes": 95, "total-bytes": 100, disk: [] },
    { name: "loop0", mountpoint: "/snap/core22/1", type: "squashfs", "used-bytes": 77594624, "total-bytes": 77594624, disk: [] },
    { name: "sr0", mountpoint: "/media/cdrom", type: "iso9660", "used-bytes": 655360000, "total-bytes": 655360000, disk: [] },
    { name: "sdc1", mountpoint: "/mnt/old", type: "xfs", disk: [] },
  ],
};

/** GET /nodes/pve/lxc/207/config. */
export const CONFIG_207: Record<string, unknown> = {
  arch: "amd64",
  cores: 1,
  digest: "0123456789abcdef0123456789abcdef01234567",
  features: "nesting=1",
  hostname: "gitea",
  memory: 512,
  net0: "name=eth0,bridge=vmbr0,firewall=1,gw=192.0.2.1,hwaddr=BC:24:11:00:00:01,ip=192.0.2.207/24,type=veth",
  onboot: 1,
  ostype: "debian",
  rootfs: "local-lvm:vm-207-disk-0,size=8G",
  swap: 512,
  unprivileged: 1,
};
