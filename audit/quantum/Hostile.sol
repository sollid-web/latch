// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test-only contracts for the Latch Quantum suites: things a safe may meet and that do not play nicely. Never deployed.

/// Calls back into `to` whenever it is paid, and remembers how that went.
contract CallsBack {
    address public to;
    bytes public data;
    bool public worked;
    bytes4 public reason;
    uint256 public times;

    function set(address to_, bytes calldata data_) external {
        (to, data, worked, reason, times) = (to_, data_, false, 0, 0);
    }

    receive() external payable {
        if (to == address(0) || times > 0) return;
        times++;
        (bool ok, bytes memory out) = to.call(data);
        worked = ok;
        if (!ok && out.length >= 4) reason = bytes4(out);
    }
}

/// A smart account whose answer to ERC-1271 can be set. Also used as the code of a wallet (EIP-7702).
contract SmartWallet {
    enum Answer {
        Yes,
        No,
        Reverts,
        TooLong,
        TooShort,
        YesWithDirt
    }

    bytes32 public allowed;
    Answer public answer;

    function allow(bytes32 hash, Answer a) external {
        (allowed, answer) = (hash, a);
    }

    function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4) {
        Answer a = answer;
        if (a == Answer.Reverts) revert("no");
        if (hash != allowed || a == Answer.No) return 0xffffffff;
        assembly ("memory-safe") {
            mstore(0, shl(224, 0x1626ba7e))
            mstore(32, 1)
            if eq(a, 3) { return(0, 64) }
            if eq(a, 4) { return(0, 4) }
            if eq(a, 5) {
                mstore8(31, 1)
                return(0, 32)
            }
        }
        return 0x1626ba7e;
    }

    receive() external payable {}
}

/// Answers every ERC-1271 question with yes: the worst code a stolen wallet could be given.
contract YesWallet {
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        return 0x1626ba7e;
    }

    receive() external payable {}
}

/// transfer() says false and moves nothing.
contract FalseToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// transfer() works and returns nothing, like the oldest dollar tokens.
contract SilentToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

/// Wraps OKB and pays it back with 2,300 gas, as WOKB does.
contract Wrapped {
    mapping(address => uint256) public balanceOf;

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        payable(msg.sender).transfer(amount);
    }

    function pay(address payable to) external payable {
        to.transfer(msg.value);
    }
}

/// Uses a lot of gas, or returns a lot of data.
contract Heavy {
    uint256 public done;
    mapping(uint256 => uint256) private slots;

    function work(uint256 n) external payable {
        for (uint256 i; i < n; ++i) {
            slots[uint256(keccak256(abi.encode(done, i)))] = 1;
        }
        done++;
    }

    function flood(uint256 size, bool ok) external {
        done++;
        assembly ("memory-safe") {
            if ok { return(0, size) }
            revert(0, size)
        }
    }

    function size(bytes calldata data) external {
        done = data.length;
    }

    /// Hides that its inner step failed.
    function tryWork(uint256 n) external {
        try this.work(n) {} catch {}
    }
}

/// Passes a call on with exactly this much gas.
contract Pinch {
    function pass(address to, uint256 gas_, bytes calldata data) external returns (bool ok, bytes memory out) {
        (ok, out) = to.call{gas: gas_}(data);
    }
}

/// A verifier that costs gas, as the real one does: burns about `COST`, then answers like the stand-in.
contract SlowVerifier {
    uint256 private constant COST = 9_000;

    fallback() external {
        bytes32 slot = keccak256(msg.data);
        uint256 start = gasleft();
        // like a built-in verifier: too little gas means no answer and nothing left
        while (start - gasleft() < COST) {}
        assembly {
            mstore(0, sload(slot))
            return(0, 32)
        }
    }
}

contract Nft {
    mapping(uint256 => address) public ownerOf;

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function transferFrom(address from, address to, uint256 id) public {
        require(ownerOf[id] == from && msg.sender == from, "owner");
        ownerOf[id] = to;
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        transferFrom(from, to, id);
        (bool ok, bytes memory out) =
            to.call(abi.encodeWithSelector(0x150b7a02, msg.sender, from, id, bytes("")));
        require(to.code.length == 0 || (ok && out.length == 32 && bytes4(out) == 0x150b7a02), "receiver");
    }
}

/// Creates a second safe-like proxy to the template and tries to take it over.
contract Imposter {
    function clone(address template) external returns (address made) {
        bytes memory code = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", template, hex"5af43d82803e903d91602b57fd5bf3"
        );
        assembly ("memory-safe") {
            made := create(0, add(code, 32), mload(code))
        }
    }

    function forward(address to, bytes calldata data) external payable returns (bytes memory out) {
        bool ok;
        (ok, out) = to.call{value: msg.value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(out, 32), mload(out))
            }
        }
    }
}

/// Does several calls one after another and says how each went, so a whole story can run inside one read-only eth_call.
contract Runner {
    struct Step {
        address to;
        uint256 value;
        bytes data;
    }

    struct Result {
        bool ok;
        bytes out;
        uint256 gasUsed;
    }

    function go(Step[] calldata steps) external payable returns (Result[] memory r) {
        r = new Result[](steps.length);
        for (uint256 i; i < steps.length; ++i) {
            uint256 before = gasleft();
            (r[i].ok, r[i].out) = steps[i].to.call{value: steps[i].value}(steps[i].data);
            r[i].gasUsed = before - gasleft();
        }
    }

    /// Runs a constructor; the address follows from this contract and the code.
    function make(bytes memory code) external returns (address made) {
        assembly ("memory-safe") {
            made := create2(0, add(code, 32), mload(code), 0)
        }
        require(made != address(0), "not made");
    }

    function codeOf(bytes calldata code) external returns (bytes memory) {
        return this.make(code).code;
    }

    receive() external payable {}
}

/// Stands in for a challenge and its safe, so a badge can be given any number and any fingerprint.
contract AnyNumber {
    bytes32 public keyHash;
    mapping(address => uint256) public firstRefused;

    constructor(bytes32 keyHash_) {
        keyHash = keyHash_;
    }

    function safe() external view returns (address) {
        return address(this);
    }

    function give(address who, uint256 number) external {
        firstRefused[who] = number;
    }
}
